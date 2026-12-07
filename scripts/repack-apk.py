"""Repackage Upward Capacitor APK with updated client/dist web assets, align, and sign."""
import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST_DIR = ROOT / "client" / "dist"
ANDROID_PUBLIC = ROOT / "android" / "app" / "src" / "main" / "assets" / "public"
APK_DIR = ROOT / "dist-apk"
BASE_APK = APK_DIR / "upward-app.orig.apk"
TARGET_APK = APK_DIR / "upward-app.apk"
UNSIGNED_APK = APK_DIR / "upward-app.unsigned.apk"
ALIGNED_APK = APK_DIR / "upward-app.aligned.apk"
KEYSTORE = Path(os.environ.get("UPWARD_KEYSTORE", str(ROOT / "upward-standalone.keystore")))

TOOLS_ROOT = Path(os.environ.get("UPWARD_TOOLS_DIR", str(ROOT.parent / "upward-tools")))
JRE_BIN = Path(os.environ.get("UPWARD_JRE_BIN", str(TOOLS_ROOT / "jre21-dist" / "jdk-21.0.13.1+2-jre" / "bin")))
JAVA = JRE_BIN / ("java.exe" if os.name == "nt" else "java")
KEYTOOL = JRE_BIN / ("keytool.exe" if os.name == "nt" else "keytool")
BT_DIR = Path(os.environ.get("UPWARD_BUILD_TOOLS_DIR", str(TOOLS_ROOT / "build-tools-dist" / "android-14")))
ZIPALIGN = BT_DIR / ("zipalign.exe" if os.name == "nt" else "zipalign")
APKSIGNER_JAR = BT_DIR / "lib" / "apksigner.jar"

KS_PASS = os.environ.get("UPWARD_KS_PASS", "upward2026")
KEY_ALIAS = os.environ.get("UPWARD_KEY_ALIAS", "upward")


def sync_android_assets():
    if ANDROID_PUBLIC.exists():
        shutil.rmtree(ANDROID_PUBLIC)
    shutil.copytree(DIST_DIR, ANDROID_PUBLIC)
    (ANDROID_PUBLIC / "cordova.js").write_bytes(b"")
    (ANDROID_PUBLIC / "cordova_plugins.js").write_bytes(b"")
    print(f"Synced {DIST_DIR} -> {ANDROID_PUBLIC}")


def ensure_base_apk():
    if not BASE_APK.exists():
        shutil.copy2(TARGET_APK, BASE_APK)
        print(f"Backed up base APK -> {BASE_APK}")


def ensure_keystore():
    if KEYSTORE.exists():
        return
    cmd = [
        str(KEYTOOL),
        "-genkeypair",
        "-v",
        "-keystore", str(KEYSTORE),
        "-storepass", KS_PASS,
        "-keypass", KS_PASS,
        "-alias", KEY_ALIAS,
        "-keyalg", "RSA",
        "-keysize", "2048",
        "-validity", "10000",
        "-dname", "CN=Upward, OU=Standalone, O=Upward, L=Local, S=Local, C=CN",
    ]
    subprocess.run(cmd, check=True)
    print(f"Created keystore -> {KEYSTORE}")


def is_old_sig_file(name: str) -> bool:
    upper = name.upper()
    if upper == "META-INF/MANIFEST.MF":
        return True
    if upper.startswith("META-INF/") and (
        upper.endswith(".SF") or upper.endswith(".RSA") or upper.endswith(".DSA") or upper.endswith(".EC")
    ):
        return True
    return False


def build_unsigned_apk():
    if UNSIGNED_APK.exists():
        UNSIGNED_APK.unlink()

    with zipfile.ZipFile(BASE_APK, "r") as zin, zipfile.ZipFile(UNSIGNED_APK, "w") as zout:
        for info in zin.infolist():
            name = info.filename
            if is_old_sig_file(name):
                continue
            if name.startswith("assets/public/"):
                continue
            data = zin.read(name)
            new_info = zipfile.ZipInfo(filename=name, date_time=info.date_time)
            new_info.compress_type = info.compress_type
            new_info.external_attr = info.external_attr
            new_info.create_system = info.create_system
            zout.writestr(new_info, data, compress_type=info.compress_type)

        # Write updated web assets
        for file_path in sorted(DIST_DIR.rglob("*")):
            if not file_path.is_file():
                continue
            rel = file_path.relative_to(DIST_DIR).as_posix()
            arcname = f"assets/public/{rel}"
            zout.write(file_path, arcname, compress_type=zipfile.ZIP_DEFLATED)

        # Preserve Capacitor empty cordova placeholders
        zout.writestr("assets/public/cordova.js", b"", compress_type=zipfile.ZIP_DEFLATED)
        zout.writestr("assets/public/cordova_plugins.js", b"", compress_type=zipfile.ZIP_DEFLATED)

    print(f"Created unsigned APK -> {UNSIGNED_APK} ({UNSIGNED_APK.stat().st_size} bytes)")


def align_and_sign():
    if ALIGNED_APK.exists():
        ALIGNED_APK.unlink()

    subprocess.run(
        [str(ZIPALIGN), "-p", "-f", "4", str(UNSIGNED_APK), str(ALIGNED_APK)],
        check=True,
    )
    print(f"Aligned APK -> {ALIGNED_APK}")

    subprocess.run(
        [
            str(JAVA),
            "-jar", str(APKSIGNER_JAR),
            "sign",
            "--ks", str(KEYSTORE),
            "--ks-key-alias", KEY_ALIAS,
            "--ks-pass", f"pass:{KS_PASS}",
            "--key-pass", f"pass:{KS_PASS}",
            "--v1-signing-enabled", "true",
            "--v2-signing-enabled", "true",
            "--v3-signing-enabled", "true",
            "--out", str(TARGET_APK),
            str(ALIGNED_APK),
        ],
        check=True,
    )

    subprocess.run(
        [str(JAVA), "-jar", str(APKSIGNER_JAR), "verify", "--verbose", str(TARGET_APK)],
        check=True,
    )

    # Clean intermediate files
    for tmp in (UNSIGNED_APK, ALIGNED_APK):
        if tmp.exists():
            tmp.unlink()
    idsig = Path(str(TARGET_APK) + ".idsig")
    if idsig.exists():
        idsig.unlink()

    print(f"\nSUCCESS! Signed standalone APK ready: {TARGET_APK} ({TARGET_APK.stat().st_size} bytes)")


if __name__ == "__main__":
    if not (DIST_DIR / "index.html").exists():
        print("ERROR: client/dist/index.html not found. Run npm run build first.", file=sys.stderr)
        sys.exit(1)
    ensure_base_apk()
    sync_android_assets()
    ensure_keystore()
    build_unsigned_apk()
    align_and_sign()

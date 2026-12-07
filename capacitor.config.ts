/**
 * Capacitor 配置：用于将本项目一键封装为原生 Android APK
 * 安装步骤详见 README.md 中的「Android 原生 APK 封装与手环通知联动指南」
 */
const config = {
  appId: 'com.upward.daily',
  appName: '日进有功',
  webDir: 'client/dist',
  server: {
    androidScheme: 'http',
    cleartext: true,
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_upward',
      iconColor: '#10B981',
      sound: 'default',
    },
  },
};

export default config;

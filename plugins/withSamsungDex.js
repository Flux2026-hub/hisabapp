let withAndroidManifest;
try {
  ({ withAndroidManifest } = require('expo/config-plugins'));
} catch {
  ({ withAndroidManifest } = require('@expo/config-plugins'));
}

module.exports = function withSamsungDex(config) {
  return withAndroidManifest(config, (cfg) => {
    const application = cfg.modResults.manifest.application?.[0];
    if (!application) return cfg;

    // 1. السماح بتكبير النافذة بحرية في وضع Samsung DeX والتلفاز
    application.$['android:resizeableActivity'] = 'true';

    // 2. دمج configChanges دون حذف القيم الأصلية لمنع إعادة تشغيل التطبيق عند تغيير حجم النافذة
    const mainActivity =
      application.activity?.find(
        (act) =>
          act.$['android:name'] === '.MainActivity' ||
          act.$['android:name']?.endsWith('.MainActivity')
      ) ?? application.activity?.[0];

    if (mainActivity) {
      mainActivity.$['android:resizeableActivity'] = 'true';
      const requiredChanges = [
        'keyboard',
        'keyboardHidden',
        'orientation',
        'screenSize',
        'screenLayout',
        'smallestScreenSize',
        'uiMode',
        'density',
        'fontScale',
      ];
      const existingChanges = (mainActivity.$['android:configChanges'] || '')
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);
      mainActivity.$['android:configChanges'] = Array.from(
        new Set([...existingChanges, ...requiredChanges])
      ).join('|');
    }

    // 3. الحفاظ على كثافة العرض واستقرار الجلسة في وضع DeX
    application['meta-data'] = application['meta-data'] || [];
    const dexMetaEntries = [
      { name: 'com.samsung.android.keepalive.density', value: 'true' },
      { name: 'com.samsung.android.multidisplay.keep_process_alive', value: 'true' },
    ];

    for (const entry of dexMetaEntries) {
      const exists = application['meta-data'].some(
        (m) => m.$['android:name'] === entry.name
      );
      if (!exists) {
        application['meta-data'].push({
          $: {
            'android:name': entry.name,
            'android:value': entry.value,
          },
        });
      }
    }

    return cfg;
  });
};

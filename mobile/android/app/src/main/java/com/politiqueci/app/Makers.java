package com.politiqueci.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import java.util.Locale;

/**
 * The phone maker's own "auto-start" screen.
 *
 * Tecno, Infinix and itel (about half of the Android phones in Côte d'Ivoire), Xiaomi, Oppo, Vivo
 * and Huawei close apps in the background and do not let them start again by themselves unless
 * the member allows it on a screen of the maker's own "phone manager". Until then a call or a
 * message only arrives when the app is opened. Android has no standard way to reach that screen
 * or to know whether the switch is on; the names below are the ones collected by the open-source
 * projects that track them (judemanutd/AutoStarter, MIT; dontkillmyapp.com), tried in order.
 * A maker renaming its screen only means the button falls back to the app's page in Settings.
 */
final class Makers {

    private Makers() {}

    private static final String[][] TRANSSION = {
        { "com.transsion.phonemaster", "com.cyin.himgr.autostart.AutoStartActivity" },
        { "com.transsion.phonemaster", "com.itel.autobootmanager.activity.AutoBootMgrActivity" },
    };
    private static final String[][] XIAOMI = {
        { "com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity" },
    };
    private static final String[][] OPPO = {
        { "com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity" },
        { "com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity" },
        { "com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity" },
    };
    private static final String[][] VIVO = {
        { "com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity" },
        { "com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager" },
        { "com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity" },
    };
    private static final String[][] HUAWEI = {
        { "com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity" },
        { "com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity" },
        { "com.hihonor.systemmanager", "com.hihonor.systemmanager.startupmgr.ui.StartupNormalAppListActivity" },
    };
    private static final String[][] ONEPLUS = {
        { "com.oneplus.security", "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity" },
    };

    private static String[][] screens() {
        String maker = (Build.MANUFACTURER + " " + Build.BRAND).toLowerCase(Locale.ROOT);
        if (maker.contains("tecno") || maker.contains("infinix") || maker.contains("itel") || maker.contains("transsion")) return TRANSSION;
        if (maker.contains("xiaomi") || maker.contains("redmi") || maker.contains("poco")) return XIAOMI;
        if (maker.contains("oppo") || maker.contains("realme")) return OPPO;
        if (maker.contains("vivo") || maker.contains("iqoo")) return VIVO;
        if (maker.contains("huawei") || maker.contains("honor")) return HUAWEI;
        if (maker.contains("oneplus")) return ONEPLUS;
        return new String[0][];
    }

    /** The maker's auto-start screen if this phone has one we know, else null. */
    static Intent autoStart(Context ctx) {
        for (String[] s : screens()) {
            Intent i = new Intent().setComponent(new ComponentName(s[0], s[1]));
            // The packages are declared in the manifest (<queries>), so this sees them on Android 11+.
            if (i.resolveActivity(ctx.getPackageManager()) != null) return i;
        }
        return null;
    }
}

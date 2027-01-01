package org.hkustgz.connect;

import android.app.AlertDialog;
import android.app.Instrumentation;
import android.view.View;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;

import java.lang.reflect.Field;

/** Exercise real Activity recreation using only public catalog and guide state. */
final class UiLifecycleDeviceCheck {
    private UiLifecycleDeviceCheck() {}

    static MainActivity run(Instrumentation runner, MainActivity original) throws Exception {
        runner.runOnMainSync(() -> {
            ((EditText) original.findViewById(R.id.search)).setText("hpc2login");
            ((CheckBox) original.findViewById(R.id.campus_only)).setChecked(true);
            original.findViewById(R.id.help).performClick();
        });
        runner.waitForIdleSync();
        AlertDialog before = dialog(original);
        int[] scroll = new int[1];
        runner.runOnMainSync(() -> {
            ScrollView reader = before.findViewById(R.id.guide_scroll);
            reader.scrollTo(0, 300);
            scroll[0] = reader.getScrollY();
            check(scroll[0] > 0);
        });
        MainActivity restored = recreate(runner, original);
        runner.runOnMainSync(() -> {
            check("hpc2login".contentEquals(((EditText) restored.findViewById(R.id.search)).getText()));
            check(((CheckBox) restored.findViewById(R.id.campus_only)).isChecked());
            LinearLayout rows = restored.findViewById(R.id.rows);
            int visible = 0;
            for (int i = 0; i < rows.getChildCount(); ++i)
                if (rows.getChildAt(i).getVisibility() == View.VISIBLE) ++visible;
            check(visible == 1);
        });
        AlertDialog reader = dialog(restored);
        runner.runOnMainSync(() -> {
            check(reader != null && reader.isShowing());
            check(((ScrollView) reader.findViewById(R.id.guide_scroll)).getScrollY() == scroll[0]);
            reader.findViewById(R.id.guide_close).performClick();
        });
        runner.waitForIdleSync();
        MainActivity closed = recreate(runner, restored);
        runner.runOnMainSync(() -> {
            check(dialog(closed) == null);
            ((EditText) closed.findViewById(R.id.search)).setText("");
            ((CheckBox) closed.findViewById(R.id.campus_only)).setChecked(false);
        });
        return closed;
    }

    private static MainActivity recreate(Instrumentation runner, MainActivity activity) {
        Instrumentation.ActivityMonitor monitor = runner.addMonitor(MainActivity.class.getName(), null, false);
        try {
            runner.runOnMainSync(activity::recreate);
            MainActivity next = (MainActivity) runner.waitForMonitorWithTimeout(monitor, 10000);
            check(next != null && next != activity);
            runner.waitForIdleSync();
            return next;
        } finally {
            runner.removeMonitor(monitor);
        }
    }

    private static AlertDialog dialog(MainActivity activity) {
        try {
            Field field = MainActivity.class.getDeclaredField("dialog");
            field.setAccessible(true);
            return (AlertDialog) field.get(activity);
        } catch (ReflectiveOperationException failure) {
            throw new AssertionError(failure);
        }
    }

    private static void check(boolean pass) {
        if (!pass) throw new AssertionError();
    }
}

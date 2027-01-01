package org.hkustgz.connect;

import android.animation.ValueAnimator;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.Instrumentation;
import android.content.Intent;
import android.graphics.Rect;
import android.net.ConnectivityManager;
import android.net.VpnService;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.DataInputStream;
import java.lang.reflect.Field;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

import org.hkustgz.connect.CampusConnection.Failure;
import org.hkustgz.connect.CampusConnection.Phase;

/** Separate instrumentation APK, disposable emulator certificate only. */
public final class ConnectDeviceTest extends Instrumentation {
    private volatile String stage = "start";
    private MainActivity activity;
    private String selectedCase;

    @Override public void onCreate(Bundle args) {
        super.onCreate(args);
        selectedCase = args == null ? "" : args.getString("case", "");
        start();
    }

    @Override public void runOnMainSync(Runnable action) {
        // Instrumentation's default runnable does not catch a UI-thread assertion.
        // Return it to onStart so it fails the check without losing the fixed stage.
        AtomicReference<Throwable> failed = new AtomicReference<>();
        super.runOnMainSync(() -> {
            try { action.run(); }
            catch (Throwable failure) { failed.set(failure); }
        });
        Throwable failure = failed.get();
        if (failure instanceof Error) throw (Error) failure;
        if (failure instanceof RuntimeException) throw (RuntimeException) failure;
        if (failure != null) throw new AssertionError(failure);
    }

    private void checkpoint(String next) {
        stage = next;
        Bundle progress = new Bundle();
        progress.putString("connect_stage", next);
        sendStatus(0, progress);
    }

    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            check(getTargetContext().getSharedPreferences("app_updates", Activity.MODE_PRIVATE).edit()
                    .putBoolean("reminders_enabled", false).commit());
            if ("underlay".equals(selectedCase)) {
                // Observe the disposable emulator's network identity before radios are disabled.
                // This case opens no Activity, socket, VPN, engine or registered callback.
                checkpoint("network callback lifecycle");
                runOnMainSync(() -> UnderlayDeviceCheck.run(getTargetContext()));
                result.putString("connect_case", "underlay");
                result.putString("connect_result", "PASS");
                finish(Activity.RESULT_OK, result);
                return;
            }
            if ("engine-startup".equals(selectedCase)) {
                checkpoint("packaged engine offline startup");
                EngineStartupDeviceCheck.run(getTargetContext(), this::checkpoint);
                result.putString("connect_case", "engine-startup");
                result.putString("connect_result", "PASS");
                finish(Activity.RESULT_OK, result);
                return;
            }
            if ("engine-upgrade".equals(selectedCase)) {
                checkpoint("packaged engine legacy recovery");
                EngineUpgradeDeviceCheck.legacy(getTargetContext(), this::checkpoint);
                result.putString("connect_case", "engine-upgrade");
                result.putString("connect_result", "PASS");
                finish(Activity.RESULT_OK, result);
                return;
            }
            if ("engine-ledger-loss".equals(selectedCase)) {
                checkpoint("packaged engine missing ledger rejection");
                EngineUpgradeDeviceCheck.missingLedger(getTargetContext(), this::checkpoint);
                result.putString("connect_case", "engine-ledger-loss");
                result.putString("connect_result", "PASS");
                finish(Activity.RESULT_OK, result);
                return;
            }
            checkpoint("offline update metadata");
            UpdatesDeviceCheck.run();
            checkpoint("cold start");
            Intent launch = new Intent(getTargetContext(), MainActivity.class)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
            activity = (MainActivity) startActivitySync(launch);
            waitForIdleSync();
            checkpoint("disabled motion");
            runOnMainSync(this::reducedMotion);
            waitForIdleSync();
            checkpoint("catalog edge rows");
            runOnMainSync(this::edges);
            checkpoint("catalog");
            runOnMainSync(this::catalog);
            waitForIdleSync();
            checkpoint("catalog and public guide recreation");
            activity = UiLifecycleDeviceCheck.run(this, activity);
            checkpoint("update preferences and deferred reminder");
            UpdatesDeviceCheck.interfaceCheck(this, activity);
            checkpoint("packaged Markdown display clipboard and document export");
            result.putString("guide_backdrop", GuideDeviceCheck.run(this, activity));
            checkpoint("packaged engine HELLO and STOP");
            engine(false);
            checkpoint("packaged engine rejects empty login");
            engine(true);
            checkpoint("nonempty login form submission");
            loginSubmission();
            checkpoint("stop before authentication");
            cancel(false);
            checkpoint("revocation callback before authentication");
            cancel(true);
            runOnMainSync(() -> activity.finish());
            result.putString("connect_case", "full");
            result.putString("connect_result", "PASS");
            finish(Activity.RESULT_OK, result);
        } catch (Throwable failure) {
            // No exception messages, URLs, user inputs or logcat are exported.
            result.putString("connect_result", "FAIL " + stage + " " + failure.getClass().getSimpleName());
            finish(Activity.RESULT_CANCELED, result);
        }
    }

    private void reducedMotion() {
        check(!ValueAnimator.areAnimatorsEnabled());
        TextView label = activity.findViewById(R.id.phase);
        activity.onChanged(new CampusConnection.Snapshot(Phase.STARTING, Failure.NONE, false));
        check(label.getAlpha() == 1f && label.getTranslationY() == 0f);
        check(activity.getString(R.string.starting).contentEquals(label.getText()));
        activity.onChanged(CampusConnection.snapshot());
        check(label.getAlpha() == 1f && label.getTranslationY() == 0f);
        check(activity.getString(R.string.idle).contentEquals(label.getText()));
    }

    private void edges() {
        ScrollView page = activity.findViewById(R.id.page);
        LinearLayout rows = activity.findViewById(R.id.rows);
        check(page.getClipToPadding() && rows.getChildCount() > 0);
        Rect visible = new Rect();
        for (int index : new int[] {0, rows.getChildCount() - 1}) {
            page.scrollTo(0, index == 0 ? 0 : page.getChildAt(0).getHeight());
            View row = rows.getChildAt(index);
            check(row.getLocalVisibleRect(visible) && visible.height() == row.getHeight());
            int[] parent = new int[2], point = new int[2];
            page.getLocationInWindow(parent);
            row.getLocationInWindow(point);
            check(point[1] >= parent[1] + page.getPaddingTop());
            check(point[1] + row.getHeight() <= parent[1] + page.getHeight() - page.getPaddingBottom());
        }
        page.scrollTo(0, 0);
    }

    private void catalog() {
        check(CampusConnection.snapshot().phase == Phase.IDLE);
        check(VpnService.prepare(activity) == null);
        LinearLayout rows = activity.findViewById(R.id.rows);
        EditText search = activity.findViewById(R.id.search);
        CheckBox campusOnly = activity.findViewById(R.id.campus_only);
        check(rows.getChildCount() == 45 && visible(rows) == 45);
        campusOnly.performClick();
        check(visible(rows) == 5);
        search.setText("hpc2login");
        check(visible(rows) == 1);
        search.setText("no-match.invalid");
        check(visible(rows) == 0 && activity.findViewById(R.id.empty).getVisibility() == View.VISIBLE);
        campusOnly.performClick();
        search.setText("选课");
        check(visible(rows) > 0);
        search.setText("");
        check(visible(rows) == 45);
        Button button = activity.findViewById(R.id.connection);
        TextView detail = activity.findViewById(R.id.detail);
        for (Failure code : Failure.values()) {
            activity.onChanged(new CampusConnection.Snapshot(Phase.IDLE, code, false));
            check(button.isEnabled() && detail.getText().length() > 0);
        }
        activity.onChanged(CampusConnection.snapshot());
        byte[] invalid = {10};
        byte[] other = {32};
        CampusConnection.connect(activity, invalid, other);
        check(invalid[0] == 0 && other[0] == 0);
        check(CampusConnection.snapshot().failure == Failure.INVALID_INPUT && CampusConnection.owner == null);
    }

    private static int visible(LinearLayout rows) {
        int result = 0;
        for (int i = 0; i < rows.getChildCount(); ++i) {
            if (rows.getChildAt(i).getVisibility() == View.VISIBLE) ++result;
        }
        return result;
    }

    private void engine(boolean malformed) throws Exception {
        Process engine = EngineProcess.launch(activity);
        try (DataInputStream status = new DataInputStream(engine.getInputStream())) {
            EngineWire.hello(status);
            engine.getOutputStream().write(malformed ? new byte[] {1, 0, 0} : EngineWire.HALT);
            engine.getOutputStream().close();
            check(status.readUnsignedByte() == EngineWire.CLOSED && status.readUnsignedShort() == 2);
            check(EngineWire.failure(status.readUnsignedByte()) == (malformed ? Failure.INVALID_INPUT : Failure.NONE));
            check(status.readUnsignedByte() == 0);
            check(engine.waitFor(5, TimeUnit.SECONDS) && engine.exitValue() == (malformed ? 1 : 0));
        } finally {
            if (engine.isAlive()) engine.destroyForcibly();
        }
    }

    private void loginSubmission() throws Exception {
        runOnMainSync(() -> {
            check(activity.getSystemService(ConnectivityManager.class).getActiveNetwork() == null);
            check(CampusConnection.snapshot().phase == Phase.IDLE);
            check(VpnService.prepare(activity) == null);
            check(activity.findViewById(R.id.connection).performClick());
        });
        waitForIdleSync();
        runOnMainSync(() -> {
            AlertDialog notice = activityDialog();
            check(notice != null && notice.isShowing());
            notice.getButton(AlertDialog.BUTTON_POSITIVE).performClick();
        });
        // AlertDialog dispatches its standard positive callback through the main handler.
        waitForIdleSync();
        AlertDialog[] login = new AlertDialog[1];
        try {
            cancel(false, () -> {
                login[0] = activityDialog();
                check(login[0] != null && login[0].isShowing());
                check((login[0].getWindow().getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE) != 0);
                EditText account = login[0].findViewById(R.id.account);
                EditText password = login[0].findViewById(R.id.password);
                account.setText("offline-fixture.invalid");
                password.setText("offline-device-fixture");
                Button submit = login[0].getButton(AlertDialog.BUTTON_POSITIVE);
                check(submit.performClick());
                check(!submit.isEnabled() && !login[0].isShowing());
                check(account.length() == 0 && password.length() == 0);
            });
            runOnMainSync(() -> {
                Button action = activity.findViewById(R.id.connection);
                TextView headline = activity.findViewById(R.id.phase);
                check(action.isEnabled() && activity.getString(R.string.connect).contentEquals(action.getText()));
                check(activity.getString(R.string.idle).contentEquals(headline.getText()));
            });
        } finally {
            runOnMainSync(() -> {
                if (login[0] != null) login[0].dismiss();
                CampusConnection.disconnect(activity);
            });
            waitForIdleSync();
        }
    }

    private AlertDialog activityDialog() {
        try {
            Field field = MainActivity.class.getDeclaredField("dialog");
            field.setAccessible(true);
            return (AlertDialog) field.get(activity);
        } catch (ReflectiveOperationException failure) {
            throw new AssertionError(failure);
        }
    }

    private void cancel(boolean revoke) throws Exception {
        cancel(revoke, () -> {
            byte[] login = {1};
            byte[] value = {2};
            CampusConnection.connect(activity, login, value);
            check(login[0] == 0 && value[0] == 0);
        });
    }

    private void cancel(boolean revoke, Runnable submit) throws Exception {
        AtomicBoolean attached = new AtomicBoolean();
        AtomicBoolean unexpected = new AtomicBoolean();
        CountDownLatch closed = new CountDownLatch(1);
        CampusConnection.Listener observer = state -> {
            if (state.phase == Phase.STARTING && CampusConnection.owner != null
                    && attached.compareAndSet(false, true)) {
                // This callback runs synchronously before the worker can accept credentials.
                TextView headline = activity.findViewById(R.id.phase);
                Button action = activity.findViewById(R.id.connection);
                if (!activity.getString(R.string.starting).contentEquals(headline.getText())
                        || !activity.getString(R.string.cancel).contentEquals(action.getText())
                        || !action.isEnabled()) unexpected.set(true);
                if (revoke) CampusConnection.owner.onRevoke();
                else CampusConnection.disconnect(activity);
            } else if (state.phase == Phase.IDLE && attached.get()) {
                if (state.failure != (revoke ? Failure.PERMISSION : Failure.NONE)
                        || CampusConnection.owner != null) unexpected.set(true);
                closed.countDown();
            } else if (state.phase == Phase.AUTHENTICATING || state.phase == Phase.PREPARING
                    || state.phase == Phase.CONNECTED) {
                unexpected.set(true);
                CampusConnection.disconnect(activity);
            }
        };
        try {
            runOnMainSync(() -> {
                CampusConnection.observe(observer);
                submit.run();
            });
            check(closed.await(12, TimeUnit.SECONDS) && !unexpected.get());
            waitForIdleSync();
        } finally {
            runOnMainSync(() -> CampusConnection.remove(observer));
        }
    }

    private static void check(boolean pass) {
        if (!pass) throw new AssertionError();
    }
}

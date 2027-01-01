package org.hkustgz.connect;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.ActivityManager;
import android.content.res.Configuration;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.PowerManager;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.text.style.RelativeSizeSpan;
import android.text.style.StyleSpan;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.util.function.Consumer;

/** The reader, clipboard and document picker share the packaged UTF-8 source. */
final class GuidePanel {
    private GuidePanel() {}

    static AlertDialog show(Activity owner, GuideDocument guide, Runnable save, Runnable notifications) {
        return show(owner, guide, save, notifications, null, 0, null);
    }

    static AlertDialog show(Activity owner, GuideDocument guide, Runnable save, Runnable notifications,
                            Runnable updates, int initialScroll, Runnable dismissed) {
        ScrollView panel = (ScrollView) owner.getLayoutInflater().inflate(R.layout.guide, null, false);
        AlertDialog dialog = new AlertDialog.Builder(owner, R.style.GuideTheme).setView(panel).create();
        Configuration config = owner.getResources().getConfiguration();
        float dp = owner.getResources().getDisplayMetrics().density;
        if (config.screenWidthDp >= 390 && config.fontScale <= 1.15f) {
            LinearLayout row = panel.findViewById(R.id.guide_actions);
            row.setOrientation(LinearLayout.HORIZONTAL);
            for (int i = 0; i < row.getChildCount(); ++i) {
                LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0,
                        LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
                if (i != 0) params.setMarginStart(Math.round(10 * dp));
                row.getChildAt(i).setLayoutParams(params);
            }
        }
        panel.findViewById(R.id.guide_close).setOnClickListener(v -> dialog.dismiss());
        panel.findViewById(R.id.guide_done).setOnClickListener(v -> dialog.dismiss());
        panel.findViewById(R.id.guide_copy).setOnClickListener(v -> {
            try {
                guide.copy(owner);
                if (Build.VERSION.SDK_INT < 33)
                    Toast.makeText(owner, R.string.copied, Toast.LENGTH_SHORT).show();
            } catch (SecurityException | IllegalStateException denied) {
                Toast.makeText(owner, R.string.copy_failed, Toast.LENGTH_LONG).show();
            }
        });
        panel.findViewById(R.id.guide_save).setOnClickListener(v -> save.run());
        View version = panel.findViewById(R.id.guide_updates);
        if (updates == null) version.setVisibility(View.GONE);
        else version.setOnClickListener(v -> {
            dialog.dismiss();
            updates.run();
        });
        if (notifications != null) {
            View enable = panel.findViewById(R.id.guide_notifications);
            enable.setVisibility(View.VISIBLE);
            enable.setOnClickListener(v -> {
                dialog.dismiss();
                notifications.run();
            });
        }
        TextView body = panel.findViewById(R.id.guide_body);
        body.setText(styled(owner, guide.text));
        int anchor = guide.text.indexOf("\n## Connect to campus\n");
        View jump = panel.findViewById(R.id.guide_jump);
        if (anchor < 0) jump.setVisibility(View.GONE);
        else jump.setOnClickListener(v -> {
            if (body.getLayout() == null) return;
            int line = body.getLayout().getLineForOffset(anchor + 1);
            int y = body.getTop() + body.getLayout().getLineTop(line);
            panel.scrollTo(0, y);
        });
        if (initialScroll > 0) panel.addOnLayoutChangeListener(new View.OnLayoutChangeListener() {
            @Override public void onLayoutChange(View view, int left, int top, int right, int bottom,
                                                  int oldLeft, int oldTop, int oldRight, int oldBottom) {
                if (bottom <= top) return;
                panel.removeOnLayoutChangeListener(this);
                if (dialog.isShowing()) panel.scrollTo(0, initialScroll);
            }
        });
        dialog.show();
        Window window = dialog.getWindow();
        window.setLayout(Math.round(Math.min(config.screenWidthDp - 28, 600) * dp),
                WindowManager.LayoutParams.WRAP_CONTENT);
        Runnable releaseBackdrop = backdrop(owner, dialog, dp);
        dialog.setOnDismissListener(unused -> {
            releaseBackdrop.run();
            if (dismissed != null) dismissed.run();
        });
        return dialog;
    }

    private static SpannableString styled(Activity owner, String text) {
        SpannableString styled = new SpannableString(text);
        int start = 0;
        for (String line : text.split("\n")) {
            int end = start + line.length();
            if (line.startsWith("#")) {
                int flags = Spanned.SPAN_EXCLUSIVE_EXCLUSIVE;
                styled.setSpan(new StyleSpan(Typeface.BOLD), start, end, flags);
                styled.setSpan(new RelativeSizeSpan(1.12f), start, end, flags);
                styled.setSpan(new ForegroundColorSpan(owner.getColor(R.color.navy)), start, end, flags);
            }
            start = end + 1;
        }
        return styled;
    }

    // Only the public guide uses platform blur. Never sample a credential window.
    private static Runnable backdrop(Activity owner, AlertDialog dialog, float dp) {
        Window window = dialog.getWindow();
        GradientDrawable surface = new GradientDrawable();
        surface.setCornerRadius(24 * dp);
        surface.setColor(owner.getColor(R.color.warm));
        window.setBackgroundDrawable(surface);
        window.setDimAmount(0.43f);
        if (Build.VERSION.SDK_INT < 31 || owner.getSystemService(ActivityManager.class).isLowRamDevice()
                || owner.getSystemService(PowerManager.class).isPowerSaveMode()) return () -> {};
        WindowManager manager = owner.getWindowManager();
        Consumer<Boolean> update = enabled -> {
            if (!dialog.isShowing()) return;
            surface.setAlpha(enabled ? 235 : 255);
            window.setBackgroundBlurRadius(enabled ? 52 : 0);
            window.setDimAmount(enabled ? 0.30f : 0.43f);
        };
        manager.addCrossWindowBlurEnabledListener(update);
        return () -> manager.removeCrossWindowBlurEnabledListener(update);
    }
}

package org.hkustgz.connect;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;

import java.util.Arrays;

/** The sole owner of editable credentials. No entries survive dismissal or backgrounding. */
final class CampusLogin {
    private CampusLogin() {}

    static AlertDialog show(Activity owner) {
        View form = owner.getLayoutInflater().inflate(R.layout.login, null, false);
        EditText account = form.findViewById(R.id.account);
        EditText password = form.findViewById(R.id.password);
        AlertDialog dialog = new AlertDialog.Builder(owner)
                .setTitle(R.string.login).setView(form)
                .setNegativeButton(R.string.cancel, null)
                .setPositiveButton(R.string.connect, null).create();
        dialog.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        dialog.setOnDismissListener(unused -> {
            account.getText().clear();
            password.getText().clear();
        });
        dialog.show();
        View submit = dialog.getButton(DialogInterface.BUTTON_POSITIVE);
        submit.setFilterTouchesWhenObscured(true);
        submit.setOnClickListener(v -> {
            if (!dialog.isShowing() || CampusConnection.snapshot().phase != CampusConnection.Phase.IDLE) {
                dialog.dismiss();
                return;
            }
            byte[] user = CampusInput.encode(account.getText());
            byte[] secret = CampusInput.encode(password.getText());
            if (user == null || secret == null) {
                if (user != null) Arrays.fill(user, (byte) 0);
                if (secret != null) Arrays.fill(secret, (byte) 0);
                form.findViewById(R.id.input_error).setVisibility(View.VISIBLE);
                return;
            }
            submit.setEnabled(false);
            account.getText().clear();
            password.getText().clear();
            dialog.dismiss();
            // The service owner consumes and wipes both arrays, including on failure.
            CampusConnection.connect(owner, user, secret);
        });
        password.setOnEditorActionListener((v, id, event) ->
                id == EditorInfo.IME_ACTION_DONE && submit.performClick());
        return dialog;
    }
}

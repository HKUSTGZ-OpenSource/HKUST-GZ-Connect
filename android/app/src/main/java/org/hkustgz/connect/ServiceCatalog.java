package org.hkustgz.connect;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Typeface;
import android.net.Uri;
import android.text.Editable;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.TextWatcher;
import android.text.style.ForegroundColorSpan;
import android.text.style.RelativeSizeSpan;
import android.text.style.StyleSpan;
import android.view.View;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

final class ServiceCatalog {
    private final Activity owner;
    private final Runnable connect;
    private final List<Entry> entries = new ArrayList<>();
    private final LinearLayout rows;
    private final TextView count;
    private final TextView empty;
    private final EditText search;
    private final CheckBox campusOnly;

    ServiceCatalog(Activity owner, Runnable connect) {
        this.owner = owner;
        this.connect = connect;
        rows = owner.findViewById(R.id.rows);
        count = owner.findViewById(R.id.count);
        empty = owner.findViewById(R.id.empty);
        search = owner.findViewById(R.id.search);
        campusOnly = owner.findViewById(R.id.campus_only);
        try {
            read();
        } catch (IOException | JSONException | IllegalArgumentException invalid) {
            entries.clear();
            empty.setText(R.string.catalog_error);
            empty.setVisibility(View.VISIBLE);
            search.setEnabled(false);
            campusOnly.setEnabled(false);
            return;
        }
        for (Entry entry : entries) {
            Button button = (Button) owner.getLayoutInflater().inflate(R.layout.service_row, rows, false);
            button.setText(entry.label(owner));
            if (entry.campus) button.setCompoundDrawablesRelativeWithIntrinsicBounds(0, 0, R.drawable.campus, 0);
            button.setOnClickListener(v -> open(entry));
            rows.addView(button);
        }
        search.setAccessibilityDelegate(new View.AccessibilityDelegate() {
            @Override public void onInitializeAccessibilityNodeInfo(View host, AccessibilityNodeInfo node) {
                super.onInitializeAccessibilityNodeInfo(host, node);
                node.setHintText(owner.getString(R.string.search_scope));
            }
        });
        search.setOnEditorActionListener((view, id, event) -> {
            if (id != EditorInfo.IME_ACTION_SEARCH) return false;
            owner.getSystemService(InputMethodManager.class)
                    .hideSoftInputFromWindow(search.getWindowToken(), 0);
            return true;
        });
        search.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int n, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int n) {}
            @Override public void afterTextChanged(Editable s) { filter(); }
        });
        campusOnly.setOnCheckedChangeListener((button, checked) -> filter());
        filter();
    }

    private void read() throws IOException, JSONException {
        String language = owner.getResources().getConfiguration().getLocales().get(0).getLanguage();
        String locale = "zh".equals(language) ? "zh" : "en";
        ByteArrayOutputStream data = new ByteArrayOutputStream();
        try (InputStream input = owner.getAssets().open("builtin-resources.json")) {
            byte[] bytes = new byte[4096];
            int n;
            while ((n = input.read(bytes)) != -1) {
                if (data.size() + n > 256 * 1024) throw new IOException();
                data.write(bytes, 0, n);
            }
        }
        JSONObject file = new JSONObject(new String(data.toByteArray(), StandardCharsets.UTF_8));
        if (file.getInt("schemaVersion") != 1) throw new IOException();
        JSONArray services = file.getJSONArray("resources");
        if (services.length() < 1 || services.length() > 128) throw new IOException();
        for (int i = 0; i < services.length(); i++) {
            entries.add(new Entry(services.getJSONObject(i), locale));
        }
    }

    private void filter() {
        String query = search.getText().toString().trim().toLowerCase(Locale.ROOT);
        int matches = 0;
        for (int i = 0; i < entries.size(); ++i) {
            Entry item = entries.get(i);
            boolean visible = (!campusOnly.isChecked() || item.campus) && item.index.contains(query);
            rows.getChildAt(i).setVisibility(visible ? View.VISIBLE : View.GONE);
            if (visible) ++matches;
        }
        count.setText(owner.getString(R.string.result_count, matches, entries.size()));
        empty.setVisibility(matches == 0 ? View.VISIBLE : View.GONE);
    }

    private void open(Entry entry) {
        if (entry.campus && CampusConnection.snapshot().phase != CampusConnection.Phase.CONNECTED) {
            connect.run();
            return;
        }
        try {
            owner.startActivity(new Intent(Intent.ACTION_VIEW, entry.url)
                    .addCategory(Intent.CATEGORY_BROWSABLE));
        } catch (ActivityNotFoundException | SecurityException error) {
            Toast.makeText(owner, R.string.browser_error, Toast.LENGTH_LONG).show();
        }
    }

    private static final class Entry {
        final Uri url;
        final String title;
        final String description;
        final String index;
        final boolean campus;

        Entry(JSONObject item, String locale) throws JSONException {
            url = Uri.parse(item.getString("url"));
            if (!"https".equals(url.getScheme()) || url.getHost() == null || url.getUserInfo() != null
                    || url.getPort() != -1 || !url.getHost().matches("[A-Za-z0-9.-]+")) {
                throw new IllegalArgumentException();
            }
            String route = item.getString("route");
            campus = "campus".equals(route);
            if (!campus && !"direct".equals(route)) throw new IllegalArgumentException();
            JSONObject names = item.getJSONObject("localizedName");
            JSONObject details = item.getJSONObject("localizedDescription");
            title = names.getString(locale);
            description = details.getString(locale);
            index = (names.getString("zh") + " " + names.getString("en") + " " +
                    details.getString("zh") + " " + details.getString("en") + " " +
                    item.getJSONArray("keywords").join(" ") + " " + url.getHost()).toLowerCase(Locale.ROOT);
        }

        int routeLabel() { return campus ? R.string.campus_route : R.string.direct_route; }

        SpannableString label(Activity owner) {
            String route = owner.getString(routeLabel());
            String summary = owner.getString(R.string.route_summary, route, description);
            SpannableString text = new SpannableString(title + "\n" + summary);
            int start = title.length() + 1;
            int flags = Spanned.SPAN_EXCLUSIVE_EXCLUSIVE;
            text.setSpan(new StyleSpan(Typeface.BOLD), 0, title.length(), flags);
            text.setSpan(new RelativeSizeSpan(0.85f), start, text.length(), flags);
            text.setSpan(new ForegroundColorSpan(owner.getColor(R.color.muted)),
                    start + route.length(), text.length(), flags);
            int color = campus ? R.color.gold_text : R.color.navy;
            text.setSpan(new StyleSpan(Typeface.BOLD), start, start + route.length(), flags);
            text.setSpan(new ForegroundColorSpan(owner.getColor(color)), start, start + route.length(), flags);
            return text;
        }
    }
}

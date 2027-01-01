package org.hkustgz.connect;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import javax.net.ssl.HttpsURLConnection;

/** Bounded, anonymous metadata reads from the project's immutable GitHub repository ID. */
final class UpdateClient {
    static final long REPOSITORY_ID = 1279507615L;
    static final String REPOSITORY_NAME = "HKUST-GZ-Connect";
    private static final String API = "https://api.github.com/repositories/" + REPOSITORY_ID;
    private static final int TIMEOUT_MS = 8000, MAX_BYTES = 1024 * 1024;

    static final class Release {
        final ReleaseVersion version;
        final String url;
        final boolean androidReady;
        final String snapshot;

        Release(ReleaseVersion version, String url, boolean androidReady, String snapshot) {
            this.version = version;
            this.url = url;
            this.androidReady = androidReady;
            this.snapshot = snapshot;
        }

        boolean newerThan(String current) {
            ReleaseVersion installed = ReleaseVersion.parse(current);
            return installed != null && version.compareTo(installed) > 0;
        }
    }

    private UpdateClient() {}

    static Release restore(String snapshot) {
        if (snapshot == null || snapshot.length() > 8192) return null;
        try {
            JSONObject data = new JSONObject(snapshot);
            return release(data.getJSONObject("repository"), data.getJSONObject("release"));
        } catch (IOException | JSONException | IllegalArgumentException invalid) {
            return null;
        }
    }

    static Release check() throws IOException {
        try {
            JSONObject repository = fetch(API);
            String canonical = repositoryApi(repository);
            return release(repository, fetch(canonical + "/releases/latest"));
        } catch (JSONException | IllegalArgumentException malformed) {
            throw new IOException("Invalid update metadata", malformed);
        }
    }

    static String repositoryApi(JSONObject repository) throws JSONException, IOException {
        JSONObject owner = repository.getJSONObject("owner");
        String login = owner.getString("login");
        if (!login.matches("[A-Za-z0-9][A-Za-z0-9-]{0,38}")) throw new IOException("Invalid owner");
        String name = login + "/" + REPOSITORY_NAME;
        String api = "https://api.github.com/repos/" + name;
        if (repository.getLong("id") != REPOSITORY_ID
                || !REPOSITORY_NAME.equals(repository.getString("name"))
                || !name.equals(repository.getString("full_name"))
                || !Boolean.FALSE.equals(repository.opt("private"))
                || !Boolean.FALSE.equals(repository.opt("archived"))
                || !Boolean.FALSE.equals(repository.opt("disabled"))
                || !"public".equals(repository.getString("visibility"))
                || !api.equals(repository.getString("url"))
                || !("https://github.com/" + name).equals(repository.getString("html_url"))
                || !(api + "/releases{/id}").equals(repository.getString("releases_url")))
            throw new IOException("Unrecognized update repository");
        return api;
    }

    static Release release(JSONObject repository, JSONObject document) throws JSONException, IOException {
        String api = repositoryApi(repository);
        String web = repository.getString("html_url");
        String tag = document.getString("tag_name");
        ReleaseVersion version = ReleaseVersion.parse(tag);
        String url = web + "/releases/tag/" + tag;
        if (version == null || !Boolean.FALSE.equals(document.opt("draft"))
                || !Boolean.FALSE.equals(document.opt("prerelease"))
                || !url.equals(document.getString("html_url"))
                || !(api + "/releases/" + document.getLong("id")).equals(document.getString("url")))
            throw new IOException("Unrecognized stable release");
        boolean ready = false;
        JSONArray selected = new JSONArray();
        JSONArray assets = document.getJSONArray("assets");
        if (assets.length() > 128) throw new IOException("Too many release assets");
        String apk = "hkustgzconnect-" + version.name + "-android.apk";
        for (int i = 0; i < assets.length(); i++) {
            JSONObject asset = assets.getJSONObject(i);
            if (apk.equals(asset.optString("name")) && "uploaded".equals(asset.optString("state"))
                    && asset.optLong("size") > 0
                    && (web + "/releases/download/" + tag + "/" + apk)
                            .equals(asset.optString("browser_download_url"))) {
                ready = true;
                if (selected.length() == 0) selected.put(new JSONObject(asset, new String[] {
                        "name", "size", "state", "browser_download_url"}));
            }
        }
        JSONObject savedRepository = new JSONObject(repository, new String[] {"id", "name",
                "full_name", "private", "archived", "disabled", "visibility", "url", "html_url", "releases_url"});
        savedRepository.put("owner", new JSONObject().put("login",
                repository.getJSONObject("owner").getString("login")));
        JSONObject savedRelease = new JSONObject(document, new String[] {
                "id", "tag_name", "draft", "prerelease", "url", "html_url"}).put("assets", selected);
        String snapshot = new JSONObject().put("repository", savedRepository)
                .put("release", savedRelease).toString();
        return new Release(version, url, ready, snapshot);
    }

    private static JSONObject fetch(String address) throws IOException, JSONException {
        if (Thread.currentThread().isInterrupted()) throw new IOException("Check cancelled");
        HttpsURLConnection connection = (HttpsURLConnection) new URL(address).openConnection();
        long deadline = System.nanoTime() + TIMEOUT_MS * 1_000_000L;
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            connection.setUseCaches(false);
            connection.setRequestProperty("Accept", "application/vnd.github+json");
            connection.setRequestProperty("User-Agent", "hkustgzconnect-android-update-check");
            if (connection.getResponseCode() != 200 || connection.getContentLengthLong() > MAX_BYTES)
                throw new IOException("Update service unavailable");
            try (InputStream input = connection.getInputStream();
                    ByteArrayOutputStream output = new ByteArrayOutputStream()) {
                byte[] block = new byte[8192];
                while (true) {
                    long remaining = (deadline - System.nanoTime()) / 1_000_000L;
                    if (remaining <= 0 || Thread.currentThread().isInterrupted())
                        throw new IOException("Update check timed out");
                    connection.setReadTimeout((int) Math.min(TIMEOUT_MS, remaining));
                    int count = input.read(block);
                    if (count == -1) break;
                    if (output.size() + count > MAX_BYTES) throw new IOException("Update response too large");
                    output.write(block, 0, count);
                }
                return new JSONObject(new String(output.toByteArray(), StandardCharsets.UTF_8));
            }
        } finally {
            connection.disconnect();
        }
    }
}

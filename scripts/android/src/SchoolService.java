package io.github.uestccli.campus;

import android.app.Service;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.webkit.*;
import java.io.*;

/** Short-lived job bound only by this app. Uses the same school process as the visible login. */
public final class SchoolService extends Service {
    private static boolean initialized;
    private WebView web;
    private ResultReceiver receiver;
    private SchoolRead current;

    static void initProfile() {
        if (!initialized) {
            WebView.setDataDirectorySuffix("school");
            initialized = true;
        }
    }

    static boolean verifiedPage(String url) {
        if (url == null) return false;
        Uri uri = Uri.parse(url);
        String path = SchoolActivity.schoolPath(uri);
        return SchoolActivity.allowed(uri, true) && SchoolActivity.EAMS.equals(uri.getHost()) &&
            ("/eams/home.action".equals(path) || "/eams/courseTableForStd.action".equals(path) ||
             "/eams/stdExamTable.action".equals(path));
    }

    @Override public IBinder onBind(Intent intent) {
        receiver = intent.getParcelableExtra("result");
        String account = intent.getStringExtra("account"), term = intent.getStringExtra("term");
        IBinder binder = new Binder();
        if (account == null || !account.equals(getSharedPreferences("school-view", MODE_PRIVATE).getString("account", null))) {
            complete("verify");
            return binder;
        }
        initProfile();
        WebView.setWebContentsDebuggingEnabled(false);
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                if (r.isForMainFrame() && !verifiedPage(r.getUrl().toString())) {
                    complete("verify");
                    return true;
                }
                return !SchoolActivity.allowed(r.getUrl(), r.isForMainFrame());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                if (SchoolActivity.allowed(r.getUrl(), r.isForMainFrame())) return null;
                return new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageFinished(WebView v, String url) {
                if (current != null || receiver == null || !SchoolActivity.sameDocument(url, v.getUrl())) return;
                if (!verifiedPage(url)) { complete("verify"); return; }
                current = new SchoolRead(v, stage -> {}, SchoolService.this::complete);
                current.start(term);
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) complete("network");
            }
            @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse e) {
                if (r.isForMainFrame()) complete(e.getStatusCode() == 403 ? "denied" : "network");
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
                complete("network");
                return true;
            }
        });
        web.loadUrl(SchoolActivity.BASE + "home.action");
        return binder;
    }

    private void complete(String result) {
        if (receiver == null) return;
        Bundle data = new Bundle();
        data.putString("pair", result);
        receiver.send(0, data);
        receiver = null;
    }

    @Override public void onDestroy() {
        receiver = null;
        if (current != null) current.cancel();
        if (web != null) web.destroy();
        super.onDestroy();
    }
}

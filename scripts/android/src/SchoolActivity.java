package io.github.uestccli.campus;

import android.app.Activity;
import android.content.*;
import android.graphics.Bitmap;
import android.graphics.Insets;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import org.json.JSONTokener;

/** A separate WebView profile for the school's own pages. No JS bridge is installed here. */
public final class SchoolActivity extends Activity {
    static final String EAMS = "eams.uestc.edu.cn";
    static final String BASE = "https://" + EAMS + "/eams/";
    private boolean automatic;
    private SchoolRead current;
    private boolean attempted, pageFailed;
    private static final String[] STEPS = {
        "连接教务网页", "核对学号", "确认学期", "打开课表", "读取课表", "读取期末考试",
        "读取期中考试", "读取补考", "读取缓考", "复核学号"
    };
    private int step;
    private String verificationPath;
    private WebView web;
    private TextView address, hint;
    private Button read;
    private String script, guide;
    private int navigation;

    static boolean allowed(Uri uri, boolean main) {
        if (uri == null || !"https".equals(uri.getScheme())) return false;
        String host = uri.getEncodedAuthority();
        if (host != null && host.endsWith(":443")) host = host.substring(0, host.length() - 4);
        return EAMS.equals(host) || "idas.uestc.edu.cn".equals(host) ||
            (!main && host != null && host.matches("[a-zA-Z0-9.-]+[.]uestc[.]edu[.]cn"));
    }

    // Compare encoded paths only. Ignore a servlet session suffix for page recognition,
    // never for navigation or for deciding whether a callback belongs to this document.
    static String schoolPath(Uri uri) {
        String path = uri.getEncodedPath();
        return path == null ? "" : path.replaceFirst("(?i);jsessionid=[A-Za-z0-9._~-]+$", "");
    }

    static boolean sameDocument(String finished, String current) {
        if (finished == null || current == null) return false;
        Uri a = Uri.parse(finished), b = Uri.parse(current);
        return allowed(a, true) && allowed(b, true) && a.getHost().equals(b.getHost())
            && java.util.Objects.equals(a.getEncodedPath(), b.getEncodedPath())
            && java.util.Objects.equals(a.getEncodedQuery(), b.getEncodedQuery());
    }

    private boolean academicPage() {
        if (pageFailed || web.getUrl() == null) return false;
        Uri url = Uri.parse(web.getUrl());
        return allowed(url, true) && EAMS.equals(url.getHost()) && schoolPath(url).startsWith("/eams/");
    }

    private Button button(String caption, View.OnClickListener listener) {
        Button b = new Button(this);
        b.setText(caption);
        b.setTextSize(14);
        b.setTextColor(0xff513fc3);
        b.setBackgroundColor(0xffefecff);
        b.setOnClickListener(listener);
        return b;
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (getIntent().getBooleanExtra("protect",false))
            getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        final String account = getIntent().getStringExtra("account");
        String kind = getIntent().getStringExtra("kind");
        if (Build.VERSION.SDK_INT < 28 || account == null || kind == null ||
                !kind.matches("sync|schedule|[1-4]")) { finish(); return; }
        SchoolService.initProfile();
        automatic = "sync".equals(kind);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        getWindow().setStatusBarColor(0xfff5f6fc);
        boolean schedule = automatic || "schedule".equals(kind);
        String label = schedule ? "课表" : "考表";
        guide = "请在学校页面完成验证，打开「课程管理 → 我的" + (schedule ? "课表」，选择本学期全部周次。" :
            "考试」，选择本学期" + new String[]{"期末考试","期中考试","补考","缓考"}[Integer.parseInt(kind)-1] + "。");
        if (automatic) guide = "请完成学校验证。进入教务首页后自动同步本学期课表和考表，请勿切换账号。";
        try (BufferedReader input = new BufferedReader(new InputStreamReader(
                getAssets().open("read-table.js"), StandardCharsets.UTF_8))) {
            StringBuilder source = new StringBuilder();
            for (String s; (s = input.readLine()) != null;) source.append(s).append('\n');
            script = "(" + source + ")(" + schedule + ")";
        } catch (IOException e) { finish(); return; }

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(0xfff5f6fc);
        if (Build.VERSION.SDK_INT >= 35) root.setOnApplyWindowInsetsListener((v, insets) -> {
            Insets p = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(p.left, p.top, p.right, p.bottom);
            return WindowInsets.CONSUMED;
        });
        setContentView(root);
        LinearLayout bar = new LinearLayout(this);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.addView(button("关闭", v -> finish()));
        address = new TextView(this);
        address.setGravity(Gravity.CENTER);
        address.setTextColor(0xff233154);
        bar.addView(address, new LinearLayout.LayoutParams(0, -2, 1));
        read = button(automatic ? "继续同步" : "读取" + label, v -> {
            if (current != null) {
                current.cancel();
                retry("已停止同步，本地安排未变。");
            } else if (verificationPath != null) {
                read.setEnabled(false);
                web.loadUrl(BASE + verificationPath);
            } else readTable();
        });
        read.setEnabled(false);
        bar.addView(read);
        root.addView(bar);
        int px = Math.round(12 * getResources().getDisplayMetrics().density);
        hint = new TextView(this);
        hint.setTextColor(0xff475577);
        hint.setPadding(px, px, px, px);
        hint.setText(automatic ? guide : guide + " 显示完整表格后点右上角读取并核对。");
        root.addView(hint);

        WebView.setWebContentsDebuggingEnabled(false);
        web = new WebView(this);
        root.addView(web, new LinearLayout.LayoutParams(-1, 0, 1));
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        if (automatic) settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                // Some duplicate-login notices still link to the old HTTP entry.
                if (r.isForMainFrame() && r.hasGesture() &&
                        "http://eams.uestc.edu.cn/eams/login.action".equals(r.getUrl().toString())) {
                    v.loadUrl(BASE + "login.action");
                    return true;
                }
                return !allowed(r.getUrl(), r.isForMainFrame());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                if (allowed(r.getUrl(), r.isForMainFrame())) return null;
                return new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageStarted(WebView v, String url, Bitmap icon) {
                navigation++;
                if (current != null) current.cancel();
                current = null;
                attempted = false;
                pageFailed = false;
                verificationPath = null;
                if (automatic) {
                    read.setText("继续同步");
                    hint.setText(guide);
                }
                read.setEnabled(false);
                Uri uri = Uri.parse(url);
                if (!allowed(uri, true)) { v.stopLoading(); finish(); return; }
                address.setText(uri.getHost());
            }
            @Override public void onPageFinished(WebView v, String url) {
                if (isDestroyed() || isFinishing() || pageFailed || !sameDocument(url, v.getUrl()) || attempted) return;
                read.setEnabled(academicPage());
                if (automatic && SchoolService.verifiedPage(url)) readTable();
            }
            @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
                if (r.isForMainFrame()) failed();
            }
            @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse e) {
                if (r.isForMainFrame()) failed();
            }
            private void failed() {
                pageFailed = true;
                navigation++;
                if (current != null) current.cancel();
                current = null;
                read.setEnabled(false);
                hint.setText("学校页面未加载完成，请检查校园网络。原来的课表和考表已保留。");
            }
            @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail detail) {
                finish();
                return true;
            }
        });
        // The application profile and the school profile never share a cookie store.
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptThirdPartyCookies(web, false);
        SharedPreferences prefs = getSharedPreferences("school-view", MODE_PRIVATE);
        if (account.equals(prefs.getString("account", null))) web.loadUrl(BASE + "login.action");
        else {
            web.clearCache(true);
            WebStorage.getInstance().deleteAllData();
            cookies.removeAllCookies(ignored -> {
                if (isDestroyed() || isFinishing()) return;
                prefs.edit().putString("account", account).apply();
                web.loadUrl(BASE + "login.action");
            });
        }
    }

    private void retry(String message) {
        current = null;
        hint.setText(message);
        read.setText("重新同步");
        read.setEnabled(academicPage());
    }

    private void progress(int stage) {
        step = stage;
        hint.setText("正在" + STEPS[stage] + "（" + stage + "/9）…");
    }

    private void readTable() {
        if (!academicPage()) return;
        int page = navigation;
        read.setEnabled(false);
        if (automatic) {
            if (!SchoolService.verifiedPage(web.getUrl())) {
                web.loadUrl(BASE + "home.action");
                return;
            }
            attempted = true;
            read.setText("停止同步");
            read.setEnabled(true);
            progress(0);
            current = new SchoolRead(web, this::progress, result -> {
                if (isFinishing() || isDestroyed() || navigation != page) return;
                current = null;
                String path = web.getUrl() == null ? null : schoolPath(Uri.parse(web.getUrl()));
                boolean onCourse = "/eams/courseTableForStd.action".equals(path);
                boolean onExam = "/eams/stdExamTable.action".equals(path);
                String stage = STEPS[step] + "（" + step + "/9）";
                if (step == 3 && result.startsWith("entry")) {
                    // Show only a fixed category, never an ID, response or token.
                    String why;
                    switch (result) {
                        case "entryConflict": why = "学生课表表单内有多个编号。"; break;
                        case "entryMixed": why = "学生课表的表单和脚本编号不一致。"; break;
                        case "entryBranches": why = "学校脚本有多个编号，无法确认学生课表。"; break;
                        case "entryInvalid": why = "学校返回的编号格式暂不支持。"; break;
                        case "entryScripts": why = "学校网页的课表脚本未就绪。"; break;
                        case "entryEmpty": why = "学校表单还没有填入本人课表编号。"; break;
                        default: why = "学校没有返回可识别的本人课表编号。";
                    }
                    if (result.matches("entry(Conflict|Branches|Mixed|Invalid)")) {
                        retry(stage + " · " + why + "为防止读错课表，已保留原安排。");
                    } else {
                        verificationPath = "courseTableForStd.action";
                        String action = onCourse ? "重载课表" : "打开课表";
                        retry(stage + " · " + why + "已确认学期，可点「" + action +
                                "」。若仍失败，请关闭后稍后再试。本地安排未变。");
                        read.setText(action);
                    }
                    return;
                }
                if (step == 0 && "format".equals(result)) {
                    retry("学校页面尚未加载完整。等页面显示后点「重新同步」。本地安排未变。");
                    return;
                }
                if (step == 2 && "term".equals(result)) {
                    retry("没有找到唯一的本学期编号。请核对「学年学期」，再点「重新同步」。本地安排未变。");
                    return;
                }
                if ("incomplete".equals(result)) {
                    retry(stage + "暂未收到完整数据（HTTP 202）。本地安排未变，请稍后重试。");
                    return;
                }
                if ("verify".equals(result)) {
                    if (step == 0) {
                        retry("请在学校网页完成验证，再点右上角「继续同步」。");
                        read.setText("继续同步");
                    } else if ((onCourse && step >= 2 && step <= 4) || (onExam && step >= 5 && step <= 8)) {
                        // The user already opened this form. Don't send them back to the same URL.
                        retry(stage + "未完成，学校请求验证。" + (step == 2 ?
                                "学期列表尚不可用。" : "") +
                                "如有验证，请完成后点「重新同步」。本地安排未变。");
                    } else {
                        // Only navigate after a user tap, and never follow a URL from the response.
                        boolean schedule = step >= 2 && step <= 4;
                        boolean exams = step >= 5 && step <= 8;
                        verificationPath = schedule ? "courseTableForStd.action" :
                                exams ? "stdExamTable.action" : "login.action";
                        String action = schedule ? "打开课表" : exams ? "打开考表" : "学校登录";
                        retry(stage + "时学校要求验证。点「" + action +
                                "」进入学校页面。若仍无验证入口，可关闭后手动读取。");
                        read.setText(action);
                    }
                    return;
                }
                if ("network".equals(result) || "unavailable".equals(result)) {
                    retry(stage + "未完成，请检查网络后点「重新同步」。本地安排未变。");
                    return;
                }
                if ("format".equals(result) || "term".equals(result) || "identity".equals(result)) {
                    retry(stage + "时未识别到完整数据，请核对账号与学期，或关闭后手动读取。");
                    return;
                }
                CookieManager.getInstance().flush();
                setResult(RESULT_OK, new Intent().putExtra("table", result)
                    .putExtra("syncId", getIntent().getIntExtra("syncId", -1)));
                finish();
            });
            current.start(getIntent().getStringExtra("term"));
            return;
        }
        web.evaluateJavascript(script, raw -> {
            if (isFinishing() || isDestroyed() || navigation != page || !academicPage()) return;
            read.setEnabled(true);
            try {
                Object value = new JSONTokener(raw).nextValue();
                if (value instanceof String && !((String)value).isEmpty() && ((String)value).length() <= 120000) {
                    setResult(RESULT_OK, new Intent().putExtra("table", (String)value));
                    finish();
                    return;
                }
            } catch (Exception ignored) { /* An incomplete page must never replace the cache. */ }
            hint.setText("未识别到完整表格。" + guide);
        });
    }

    @Override public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else finish();
    }

    @Override protected void onDestroy() {
        if (current != null) current.cancel();
        if (web != null) {
            ((ViewGroup) web.getParent()).removeView(web);
            web.destroy();
        }
        super.onDestroy();
    }
}

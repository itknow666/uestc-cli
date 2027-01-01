package io.github.uestccli.campus;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.ByteArrayInputStream;

public final class MainActivity extends Activity {
    private final Documents docs = new Documents(this);
    private WebView browser;
    private DeviceControls controls;
    private String route;

    static String shortcutTarget(String action) {
        if (action == null || !action.matches("io[.]github[.]uestccli[.]campus[.](plan|revision|room|knowledge|degree|todos)")) return null;
        return action.substring(action.lastIndexOf('.') + 1);
    }

    private void shortcut(Intent intent) {
        String target = shortcutTarget(intent == null ? null : intent.getAction());
        if (target == null) return;
        route = target;
        deliverShortcut();
    }

    private void deliverShortcut() {
        if (route == null || reminders == null) return;
        reminders.postMessage(new WebMessage("route:" + route));
        route = null;
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        shortcut(intent);
    }

    private WebMessagePort reminders;
    private static final int NOTIFICATIONS = 14;
    private WebMessagePort school, pendingSchool;
    private static final int SCHOOL = 12, SYNC = 13;
    private WebMessagePort syncPort, pendingSync;
    private ServiceConnection connection;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private int syncId;
    private FrameLayout root;
    private String origin;
    private TextView status;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        controls = new DeviceControls(this);
        if (saved == null) shortcut(getIntent());
        getWindow().setStatusBarColor(0xfff6f7fc);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
        root = new FrameLayout(this);
        root.setBackgroundColor(0xfff6f7fc);
        if (Build.VERSION.SDK_INT >= 35) {
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                Insets p = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                v.setPadding(p.left, p.top, p.right, p.bottom);
                return WindowInsets.CONSUMED;
            });
        }
        setContentView(root);
        status = new TextView(this);
        status.setGravity(Gravity.CENTER);
        status.setTextSize(18);
        status.setTextColor(0xff433e8b);
        status.setText("成电校园\n\n正在启动…");
        int size = (int)(76 * getResources().getDisplayMetrics().density);
        android.graphics.drawable.Drawable crest = getDrawable(R.drawable.crest);
        crest.setBounds(0, 0, size, size);
        status.setCompoundDrawables(null, crest, null, null);
        status.setCompoundDrawablePadding(size / 4);
        root.addView(status);
        Engine.start(this).whenComplete((engine, error) -> runOnUiThread(() -> {
            if (isDestroyed() || isFinishing()) return;
            if (error != null) {
                status.setText("启动未完成，请检查可用空间并重新启动应用。");
                return;
            }
            try { open(engine); }
            catch (RuntimeException e) { status.setText("无法加载网页组件，请更新系统 WebView 后重试。"); }
        }));
    }

    private boolean local(Uri uri) {
        return "http".equals(uri.getScheme()) && origin.equals("http://" + uri.getEncodedAuthority());
    }

    private void open(Engine engine) {
        origin = engine.base;
        WebView.setWebContentsDebuggingEnabled(false);
        browser = new WebView(this);
        WebSettings settings = browser.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setDomStorageEnabled(true);
        settings.setJavaScriptEnabled(true);
        settings.setSaveFormData(false);
        browser.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
        browser.setWebChromeClient(docs);
        browser.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (local(uri)) return false;
                if (request.isForMainFrame() && "https".equals(uri.getScheme()) && uri.getHost() != null &&
                        uri.getUserInfo() == null && !uri.getHost().equals("127.0.0.1") && !uri.getHost().equals("localhost")) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)); }
                    catch (ActivityNotFoundException e) { Toast.makeText(MainActivity.this, "未找到可用浏览器", Toast.LENGTH_SHORT).show(); }
                }
                return true;
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (local(request.getUrl())) return null;
                return new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (isDestroyed() || !local(Uri.parse(url))) return;
                docs.connect(view, Uri.parse(origin));
                connectReminders(view);
                if (Build.VERSION.SDK_INT >= 28) {
                    connectSchool(view);
                    connectSync(view);
                }
                status.setVisibility(View.GONE);
                view.setVisibility(View.VISIBLE);
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                recreate();
                return true;
            }
        });
        browser.setVisibility(View.INVISIBLE);
        root.addView(browser);
        if (privacyCover != null) privacyCover.bringToFront();
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptThirdPartyCookies(browser, false);
        String initial = engine.takeInitialCookie();
        if (initial == null) {
            browser.loadUrl(origin + "/");
            return;
        }
        cookies.setCookie(origin + "/", initial, ok -> {
            if (isDestroyed()) return;
            if (ok) browser.loadUrl(origin + "/");
            else status.setText("本机会话创建失败，请重新启动。");
        });
    }

    // Only the local dashboard receives this port. No cookies, URLs or credentials cross it.
    private void connectSchool(WebView view) {
        if (school != null) school.close();
        WebMessagePort[] pair = view.createWebMessageChannel();
        school = pair[0];
        school.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort sender, WebMessage message) {
                String payload = message.getData();
                if (sender != school || payload == null || payload.length() > 100) return;
                if (!payload.matches("(schedule|[1-4]):uestc-campus-v1-[A-Za-z0-9+/]{43}=")) return;
                if (pendingSchool != null || pendingSync != null) { sender.postMessage(new WebMessage("")); return; }
                String[] fields = payload.split(":");
                pendingSchool = sender;
                try {
                    startActivityForResult(new Intent(MainActivity.this, SchoolActivity.class)
                            .putExtra("protect", controls.protectedScreen())
                            .putExtra("kind", fields[0]).putExtra("account", fields[1]), SCHOOL);
                } catch (RuntimeException e) {
                    pendingSchool = null;
                    sender.postMessage(new WebMessage(""));
                }
            }
        });
        view.postWebMessage(new WebMessage("campus-school", new WebMessagePort[] { pair[1] }), Uri.parse(origin));
    }

    private void connectReminders(WebView view) {
        if (reminders != null) reminders.close();
        WebMessagePort[] pair = view.createWebMessageChannel();
        reminders = pair[0];
        reminders.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort sender, WebMessage message) {
                if (sender != reminders || isDestroyed()) return;
                if (message.getData() != null && message.getData().startsWith("device:")) {
                    controls.handle(sender, message.getData().substring(7));
                } else if ("permission".equals(message.getData())) {
                    if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                            != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                        requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATIONS);
                    } else replyPermission();
                } else if (!CampusReminders.update(MainActivity.this, message.getData())) {
                    sender.postMessage(new WebMessage("failed"));
                }
            }
        });
        view.postWebMessage(new WebMessage("campus-reminders", new WebMessagePort[]{pair[1]}), Uri.parse(origin));
        deliverShortcut();
    }

    private void replyPermission() {
        if (reminders != null) reminders.postMessage(new WebMessage(CampusReminders.allowed(this) ? "granted" : "denied"));
    }

    @Override public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grants) {
        super.onRequestPermissionsResult(requestCode, permissions, grants);
        if (requestCode == DeviceControls.CALENDAR) controls.calendarResult();
        if (requestCode == NOTIFICATIONS) replyPermission();
    }

    private void connectSync(WebView view) {
        if (syncPort != null) syncPort.close();
        WebMessagePort[] pair = view.createWebMessageChannel();
        syncPort = pair[0];
        syncPort.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort sender, WebMessage message) {
                String command = message.getData();
                if (sender != syncPort) return;
                if (pendingSchool != null || pendingSync != null || command == null || command.length() > 100 ||
                        !command.matches("(verify|auto):uestc-campus-v1-[A-Za-z0-9+/]{43}=:20[0-9]{2}-20[0-9]{2}-[12]")) {
                    sender.postMessage(new WebMessage("unavailable"));
                    return;
                }
                String[] fields = command.split(":");
                pendingSync = sender;
                int id = ++syncId;
                try {
                    boolean interactive = fields[0].equals("verify");
                    Intent request = new Intent(MainActivity.this, interactive ? SchoolActivity.class : SchoolService.class)
                            .putExtra("protect", controls.protectedScreen())
                            .putExtra("account", fields[1]).putExtra("term", fields[2]).putExtra("kind", "sync");
                    if (interactive) startActivityForResult(request.putExtra("syncId", id), SYNC);
                    else runSync(request, id);
                } catch (RuntimeException ex) { finishSync(id, "unavailable"); }
            }
        });
        view.postWebMessage(new WebMessage("campus-sync", new WebMessagePort[]{pair[1]}), Uri.parse(origin));
    }

    private void runSync(Intent request, int id) {
        ResultReceiver receiver = new ResultReceiver(handler) {
            @Override protected void onReceiveResult(int code, Bundle data) {
                finishSync(id, data == null ? null : data.getString("pair"));
            }
        };
        // The school reader lives in a second process. Send a framework receiver,
        // so its class loader doesn't need the anonymous Activity subclass.
        Parcel parcel = Parcel.obtain();
        try {
            receiver.writeToParcel(parcel, 0);
            parcel.setDataPosition(0);
            request.putExtra("result", ResultReceiver.CREATOR.createFromParcel(parcel));
        } finally {
            parcel.recycle();
        }
        ServiceConnection job = new ServiceConnection() {
            @Override public void onServiceConnected(ComponentName name, IBinder binder) {}
            @Override public void onServiceDisconnected(ComponentName name) { finishSync(id, "network"); }
            @Override public void onBindingDied(ComponentName name) { finishSync(id, "network"); }
            @Override public void onNullBinding(ComponentName name) { finishSync(id, "network"); }
        };
        if (!bindService(request, job, BIND_AUTO_CREATE)) { finishSync(id, "unavailable"); return; }
        connection = job;
        handler.postDelayed(() -> finishSync(id, "network"), 60000);
    }

    private void finishSync(int id, String value) {
        if (pendingSync == null || id != syncId) return;
        handler.removeCallbacksAndMessages(null);
        if (connection != null) {
            unbindService(connection);
            connection = null;
        }
        if (!isDestroyed() && pendingSync == syncPort)
            syncPort.postMessage(new WebMessage(value == null ? "cancel" : value));
        pendingSync = null;
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == DeviceControls.AUTH) {
            controls.result(result == RESULT_OK);
        } else if (request == SYNC) {
            if (result == RESULT_OK && data != null) {
                finishSync(data.getIntExtra("syncId", -1), data.getStringExtra("table"));
            } else finishSync(syncId, "cancel");
        } else if (request == SCHOOL) {
            String table = result == RESULT_OK && data != null ? data.getStringExtra("table") : null;
            if (pendingSchool != null && pendingSchool == school)
                school.postMessage(new WebMessage(table == null ? "" : table));
            pendingSchool = null;
        } else docs.result(request, result == RESULT_OK && data != null ? data.getData() : null);
    }

    @Override public void onBackPressed() {
        if (browser == null) { super.onBackPressed(); return; }
        browser.evaluateJavascript("(function(){" +
            "const menu=document.querySelector('.cselect.is-open .cselect-trigger');" +
            "if(menu){menu.click();return true;}" +
            "const d=document.querySelector('#confirmDialog[open]')||document.activeElement?.closest('dialog[open]')||" +
            "document.querySelector('dialog[open]');" +
            "if(!d)return false;if(d.dispatchEvent(new Event('cancel',{cancelable:true})))d.close();return true;})()", closed -> {
            if (isDestroyed() || "true".equals(closed)) return;
            if (browser.canGoBack()) browser.goBack();
            else moveTaskToBack(true);
        });
    }

    // Cover account data in the task switcher, including while a document picker is active.
    private View privacyCover;
    @Override protected void onPause() {
        if (root != null && privacyCover == null) {
            privacyCover = new View(this);
            privacyCover.setBackgroundColor(0xfff6f7fc);
            root.addView(privacyCover, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
        }
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        controls.resume();
        if (privacyCover != null) {
            root.removeView(privacyCover);
            privacyCover = null;
        }
    }

    @Override protected void onStop() {
        controls.pause();
        super.onStop();
    }

    @Override protected void onDestroy() {
        controls.destroy();
        docs.close();
        if (reminders != null) reminders.close();
        reminders = null;
        if (syncPort != null) syncPort.close();
        syncPort = null;
        finishSync(syncId, "cancel");
        if (school != null) school.close();
        school = pendingSchool = null;
        if (browser != null) {
            root.removeView(browser);
            browser.destroy();
        }
        super.onDestroy();
    }
}

import datetime
import pathlib
import runpy
import os
import sys
from unittest.mock import patch

script = pathlib.Path(__file__).resolve().parents[1]/'scripts/campus-desktop.pyw'
app = runpy.run_path(str(script))

# Read back actual Win32 icon handles, including the physical 48px frame
# used for a Windows 11 taskbar at 200% scaling.
def check_window_icons():
    gui, wc = app['gui'], app['wc']
    size = app['icon_size']
    assert [size(24, dpi) for dpi in (96, 120, 144, 168, 192)] == [24, 30, 36, 42, 48]
    assert app['icon_path']().is_file()
    desk = app['Campus'].__new__(app['Campus'])
    desk.icons = {}
    desk.browser = True
    desk.tag = 'icon-test'
    desk.next_icon_check = desk.last_open = 0
    cls = gui.WNDCLASS()
    cls.lpszClassName = 'Chrome_WidgetWin_CampusIconTest'
    cls.hInstance = app['win32api'].GetModuleHandle(None)
    cls.lpfnWndProc = {}
    atom = gui.RegisterClass(cls)
    w = desk.app_window = gui.CreateWindow(atom, 'UESTC Campus Console [icon-test]', 0,
                                         0, 0, 1, 1, 0, 0, cls.hInstance, None)
    try:
        for dpi in (192, 96):
            desk.next_icon_check = 0
            with patch.dict(desk.refresh_window_icons.__globals__, window_dpi=lambda _: dpi):
                desk.refresh_window_icons()
            for kind, logical in ((wc.ICON_SMALL, 16), (wc.ICON_BIG, 24)):
                assert gui.SendMessage(w, wc.WM_GETICON, kind, 0) == desk.icons[size(logical, dpi)]
        assert len(desk.icons) == 4
        gui.SetWindowText(w, 'Other window')
        gui.SendMessage(w, wc.WM_SETICON, wc.ICON_BIG, 0)
        desk.next_icon_check = 0
        desk.refresh_window_icons()
        assert not gui.SendMessage(w, wc.WM_GETICON, wc.ICON_BIG, 0)
    finally:
        gui.DestroyWindow(w)
        gui.UnregisterClass(atom, cls.hInstance)
        for handle in desk.icons.values():
            gui.DestroyIcon(handle)


check_window_icons()
agenda = app['Agenda']()
now = int(datetime.datetime(2026, 9, 2, 12, 0, tzinfo=app['BEIJING']).timestamp()*1000)
agenda.receive(dict(events=[['上课', now+600000, '课程', 15],['考试', now+600000,'考试',120],['考试',now+600000,'考试',1440]],
                    quiet=['22:30','07:30'],balance='20.00'))
assert agenda.due(now-7200000) == ['考试 · 130 分钟后 考试']
assert len(agenda.due(now)) == 2 and not agenda.due(now+2000)
agenda.receive({'reset':True})
assert not agenda.events and not agenda.balance
agenda.receive(dict(events=[['日程',now+20000,'例会',30]],quiet=['11:30','12:30'],balance=''))
assert not agenda.due(now)
assert not agenda.due(now+7200000)
assert app['version_number']('0.10.0') > app['version_number']('0.3.1')
import json
mock = dict(tag_name='v0.3.1', assets=[dict(browser_download_url=app['ASSETS']+'v0.3.1/uestc-cli-0.3.1.tgz',digest='sha256:'+'1'*64)])
with patch.dict(app['release_info'].__globals__, read_release=lambda *_: json.dumps(mock)):
    assert app['release_info']('0.3.0')[0] == '0.3.1'
    assert app['release_info']('0.3.1') is None
    mock['assets'][0]['browser_download_url']='https://example.org/bad'
    try:
        app['release_info']('0.3.0')
        raise AssertionError('accepted another host')
    except StopIteration:
        pass
print('Tray checks passed.')

# Install and roll back only inside a temporary fake prefix. Never touch a user's npm installation.
import hashlib
import tempfile
import time

# Two distinct events at the same instant must survive privacy mode and restarts.
with tempfile.TemporaryDirectory() as temp:
    path = pathlib.Path(temp) / 'agenda.bin'
    clock = int(time.time()*1000)
    events = [['日程', clock+300000, '示例任务', 10, key*16, clock+300000] for key in ['a', 'b']]
    events.extend([['考试', clock+600000, '示例考试', lead, 'c'*16, clock+7800000] for lead in [120,1440]])
    config = dict(owner='fixture', health='active', details=True, persist=True,
                  quiet=['00:00','00:00'], balance='10.00', events=events)
    a = app['Agenda'](path)
    a.receive(config)
    assert path.exists() and b'fixture' not in path.read_bytes()
    b = app['Agenda'](path)
    b.receive(dict(startup=True, health='active', owner='fixture'))
    assert len(b.upcoming(clock+610000)) == 1 and not b.balance
    assert len(b.due(clock)) == 3
    c = app['Agenda'](path)
    c.receive(dict(startup=True, health='active', owner='fixture'))
    assert not c.due(clock)
    c.receive(dict(config, persist=False))
    assert not path.exists()
    c.receive(dict(config, owner='other', details=False))
    assert not c.upcoming(clock) and all('示例' not in x for x in c.due(clock))
    d = app['Agenda'](path)
    d.receive(dict(startup=True, health='active', owner='fixture'))
    assert not d.events and not path.exists()
    path.write_bytes(b'broken')
    d.receive(dict(startup=True, health='active', owner='fixture'))
    assert not d.events and not path.exists()
    assert '另有' in app['reminder_text'](['示例提醒'*10]*10)
print('Encrypted queue, privacy and parallel reminders passed.')

with tempfile.TemporaryDirectory() as temp:
    root = pathlib.Path(temp).resolve() / 'node_modules'
    package = root / 'uestc-cli'
    package.mkdir(parents=True)
    manifest = package / 'package.json'
    manifest.write_text('{"name":"uestc-cli","version":"0.1.0"}',encoding='utf-8')
    mock_cli = package / 'dist/bin/uestc.js'
    info = ('0.3.0','https://example.org/test',hashlib.sha256(b'fixture').hexdigest(),'')
    def runner(_, cmd, *args):
        if 'root -g' in cmd:
            return str(root)
        if 'npm install' in cmd:
            stage = pathlib.Path(args[0]) / 'node_modules/uestc-cli'
            stage.mkdir(parents=True)
            (stage/'package.json').write_text('{"name":"uestc-cli","version":"0.3.0"}',encoding='utf-8')
        if '--version' in cmd and args[-1] == mock_cli.as_posix() and fail:
            raise ValueError('verification failed')
        return '0.3.0'

    with patch.dict(app['install_release'].__globals__,settings=lambda:('mock',package,mock_cli,None),
                    run_bash=runner,read_release=lambda *_: b'fixture'):
        fail = True
        try:
            app['install_release'](info)
            raise AssertionError('verification ignored')
        except ValueError as exc:
            assert str(exc) == 'verification failed'
        assert app['package_version'](package) == '0.1.0'
        fail = False
        backup = app['install_release'](info)
        assert app['package_version'](package) == '0.3.0'
        app['restore_release'](backup)
        assert app['package_version'](package) == '0.1.0'
print('Update rollback passed.')

# Drive the real installer logic with a temporary registry substitute and real
# Windows .lnk files confined to an isolated folder.
from types import SimpleNamespace
sys.path.insert(0, str(script.parent))
import campus_setup as setup


def rejected(call):
    try:
        call()
    except (RuntimeError, ValueError, OSError, StopIteration):
        return
    raise AssertionError('unsafe installation accepted')


with tempfile.TemporaryDirectory() as temp:
    root = pathlib.Path(temp)
    source = root / 'setup.exe'
    source.write_bytes(b'fixture')
    legacy = root / 'program'
    other = root / '中文 目录'
    shell = SimpleNamespace(SpecialFolders=lambda _: str(root),
                            CreateShortcut=app['Dispatch']('WScript.Shell').CreateShortcut)
    desktop, startup = setup.shortcut_targets(shell)
    registry = []
    def install(folder, shortcut=True):
        return setup.install(source, folder, setup.detect(), shortcut, True, True, lambda _: None)
    with patch.multiple(setup, DEFAULT=legacy, Dispatch=lambda _: shell,
                        register=registry.append, location=lambda: registry[-1] if registry else None):
        for bad in ('relative', root.anchor, str(root/'..'/'test'), 'C:/CON/foo', 'C:/a:b', '//server/share/test'):
            rejected(lambda: setup.directory(bad))
        other.mkdir()
        foreign = other / 'Campus.exe'
        foreign.write_bytes(b'other')
        rejected(lambda: install(other))
        assert foreign.read_bytes() == b'other'
        foreign.unlink()
        setup.save_link(shell, desktop, other)
        rejected(lambda: install(legacy))
        assert setup.owns_link(shell, desktop, other)
        desktop.unlink()
        install(legacy)
        assert setup.detect() == legacy and setup.owns_link(shell, desktop, legacy)
        registry.clear()  # Pre-registry releases were installed under the default path.
        assert setup.detect() == legacy
        setup.save_link(shell, startup, legacy)
        (legacy/'window.json').write_text('{}')
        (legacy/'unrelated.txt').write_text('keep')
        (legacy/'data').mkdir()
        (legacy/'data'/'fixture').write_bytes(b'fixture')
        source.write_bytes(b'updated')
        with patch.object(setup, 'register', side_effect=OSError('fixture')):
            rejected(lambda: install(legacy))
            assert (legacy/'Campus.exe').read_bytes() == b'fixture'
            rejected(lambda: install(other))
            assert setup.owns_link(shell, desktop, legacy) and setup.owns_link(shell, startup, legacy)
            assert setup.managed(legacy) and not list(other.iterdir())
        install(legacy)
        assert (legacy/'Campus.exe').read_bytes() == b'updated'
        install(other)
        assert setup.detect() == other and not (legacy/'Campus.exe').exists()
        assert setup.owns_link(shell, desktop, other) and setup.owns_link(shell, startup, other)
        assert (other/'window.json').read_text() == '{}'
        assert not (other/'unrelated.txt').exists() and (legacy/'unrelated.txt').exists()
        with patch.dict(os.environ):
            setup.configure_runtime(other/'Campus.exe')
            assert pathlib.Path(os.environ['UESTC_CLI_CONFIG_DIR']) == other/'data'
        install(other, shortcut=False)
        assert not desktop.exists() and startup.exists()
        setup.save_link(shell, desktop, legacy)
        setup.uninstall(other)
        assert not startup.exists() and setup.owns_link(shell, desktop, legacy)
        assert not (other/'Campus.exe').exists() and setup.detect() is None
        assert (other/'data'/'fixture').read_bytes() == b'fixture'
        rejected(lambda: setup.uninstall(root))
        assert source.exists()
        # Tk worker runs COM in its own apartment, with the same isolated shell.
        for theme in app['TrayPanel'].palettes:
            wizard = setup.Wizard(source, '2.1.2', app['icon_path'](), theme, lambda: None, lambda: None,
                                  None, other, False, False, True, app['crest_image'])
            wizard.root.withdraw()
            assert wizard.local_data.get() and str(wizard.portable_box['state']) == 'disabled'
            wizard.path.set(root.anchor)
            assert wizard.apply['state'] == 'disabled'
            wizard.path.set(str(other))
            assert wizard.apply['state'] == 'normal'
            with patch('tkinter.messagebox.askyesno', return_value=False):
                wizard.root.after(8000, wizard.root.destroy)
                wizard.root.after(10, wizard.submit)
                wizard.root.mainloop()
            assert setup.detect() == other and setup.portable(other)
            assert (other/'data'/'fixture').read_bytes() == b'fixture'
            setup.uninstall(other)
    print('Windows setup, migration, retained data, shortcuts and rollback passed.')

    # A Windows release may ship without a CLI archive.
    name = 'uestc-campus-2.1.3-windows-x64-setup.exe'
    url = app['ASSETS'] + 'v2.1.3/' + name
    digest = hashlib.sha256(b'setup').hexdigest()
    meta = dict(tag_name='v2.1.3', assets=[dict(browser_download_url=url, digest='sha256:'+digest)])
    def get(url, limit):
        return json.dumps(meta) if url == app['RELEASES'] else b'setup'
    with patch.dict(os.environ, LOCALAPPDATA=temp), patch.dict(app['release_info'].__globals__, FROZEN=True, read_release=get):
        info = app['release_info']('2.1.2')
        assert info[:3] == ('2.1.3', url, digest) and app['release_info']('2.1.3') is None
        for key in ('draft', 'prerelease'):
            meta[key] = True
            assert app['release_info']('2.1.2') is None
            meta[key] = False
        rejected(lambda: app['download_setup'](('2.1.3', url, '0'*64, '')))
        rejected(lambda: app['download_setup'](('2.1.3', 'https://example.org/other', digest, '')))
        assert not (root/'UestcCampus').exists()
        assert app['download_setup'](info).read_bytes() == b'setup'
        meta['assets'][0]['digest'] = ''
        rejected(lambda: app['release_info']('2.1.2'))
    print('Windows-specific update selection and SHA-256 validation passed.')


with tempfile.TemporaryDirectory() as temp:
    folder = pathlib.Path(temp)
    key = app['device_key'](folder)
    assert len(key)==64 and app['device_key'](folder)==key
    assert bytes.fromhex(key) not in (folder/'desktop-key.bin').read_bytes()
    a = app['Agenda']()
    a.receive(dict(config, persist=False, enabled=True, details=False))
    new = dict(owner='fixture',tables=['上课'],entries=[['上课',clock+5000,'example',0,'d'*16,clock+3600000]])
    assert not a.rebuild(dict(new, owner='other'))
    assert a.rebuild(new) and any(r[0]=='上课' and not r[2] for r in a.events)
    assert any(r[0]=='日程' for r in a.events)
    assert a.due(clock)
    changed_id = ['上课',clock+5000,'',15,'e'*16,clock+3600000]
    a.receive(dict(config, persist=False, events=events + [changed_id]))
    assert not a.due(clock)
    a.rebuild(new)
    assert not a.due(clock)
    import socket
    with socket.socket() as s:
        s.bind(('127.0.0.1',0))
        s.listen()
        port=s.getsockname()[1]
        assert app['free_port'](port) != port
print('Device encryption, offline queue and port fallback passed.')

metrics = app['widget_metrics']
assert [metrics(n,3840,2160)[1] for n in [96,120,144,192]] == [316,395,474,632]
assert metrics(192,800,600)[1] <= 365
assert metrics(144,1920,1080)[0] == 21
print('Monitor scaling passed.')


def check_profiles():
    with tempfile.TemporaryDirectory() as folder:
        home = pathlib.Path(folder)
        profiles = app['Profiles'](home)
        assert profiles.ids == [0, 1, 2] and profiles.add() == 3
        assert app['profile_args'](3) == ['--profile', 'campus4']
        assert app['profile_command'](3) not in range(1, 19)
        record = dict(identity='b'*64, owner='test-owner')
        profiles.observe(0, record)
        profiles.observe(1, dict(record, owner='different-login'))
        profiles.observe(2, dict(record, identity='a'*64))
        assert b'test-owner' not in profiles.identity_file(0).read_bytes()
        restored = app['Profiles'](home)
        assert restored.matches() == {0:1, 1:0} and '1 个待核验' in restored.summary()
        restored.observe(0, dict(owner='changed'))
        assert not restored.matches()
        restored.observe(1, dict(reset=True))
        assert 1 not in app['Profiles'](home).known
        removed = []
        with patch.dict(restored.remove.__globals__, forget_login=removed.append):
            try:
                restored.remove(0, 0)
                assert False
            except ValueError:
                pass
            (home/'agenda-2.bin').touch()
            (home/'background-2.enabled').touch()
            restored.remove(2, 0)
            assert removed == [2] and not (home/'agenda-2.bin').exists()
            assert not (home/'background-2.enabled').exists() and not restored.identity_file(2).exists()
        assert app['Profiles'](home).ids == [0, 1, 3]
        assert restored.add() == 4


def check_tray_panel():
    import queue
    for area in [(0, 0, 3200, 1904), (-1920, -160, 0, 864), (0, 0, 640, 480)]:
        l, t, r, b = area
        for dpi in (96, 120, 144, 192, 288):
            for cursor in [(l, t), (r-1, b-1), (l+50, b-1)]:
                x, y, width, height, _ = app['tray_geometry'](cursor, area, dpi, 462)
                assert l <= x < x+width <= r and t <= y < y+height <= b
    campus = SimpleNamespace(locked=False, masked=False, mode='', profile=0, options={}, hotkeys={31:''},
                             profiles=app['Profiles'](script/'mock'), busy_keys=lambda keys: {'T','E'},
                             agenda=app['Agenda'](), sync_label='sync', key_error='快捷键被占用 · Ctrl+Alt+T / E',
                             widget=None, checking=False, installing=False, release=None, release_label='检查更新', current_version='2.1.2',
                             messages=queue.Queue(), sync_option=lambda: script/'mock-sync-option')
    campus.agenda.health = '校园账号已登录'
    campus.agenda.warning = 'private notice'
    status = app['tray_status']
    assert status(campus)[2] == ['sync', 'private notice']
    for field in ('locked', 'masked', 'mode'):
        setattr(campus, field, '--demo' if field == 'mode' else True)
        assert not status(campus)[2]
        setattr(campus, field, '' if field == 'mode' else False)
    with patch.dict(app['Campus'].show_panel.__globals__, tray_preferences=lambda: (True, False, False)):
        assert not app['Campus'].show_panel(SimpleNamespace(panel=None))

    # Exercise the real canvas without showing it or executing any commands.
    panel = app['TrayPanel'](campus)
    try:
        panel.anchor = ((790, 590), (0, 0, 800, 600), 192)
        panel.scale = 2
        panel.visible = True
        commands = set()
        with patch.dict(panel.section.__globals__, startup=lambda: script):
            for page in ('home', 'accounts', 'settings', 'details'):
                panel.colors = panel.palettes[0 if page == 'home' else 1]
                panel.draw(page)
                for action, bounds, *_ in panel.items:
                    if isinstance(action, int):
                        commands.add(action)
                    x, y, right, bottom = bounds
                    assert 0 <= x < right <= 320 and 0 <= y < bottom <= panel.total / panel.scale
            assert commands == set(range(1, 19)) | {11001,11002}

            def activate(action):
                panel.activate(next(i for i, item in enumerate(panel.items) if item[0] == action))

            def page_text():
                return ' '.join(panel.canvas.itemcget(i, 'text') for i in panel.canvas.find_all()
                                if panel.canvas.type(i) == 'text')

            panel.draw('settings')
            with patch.dict(panel.section.__globals__, HOME=script/'mock'):
                activate(13)
                assert panel.page == 'history' and '暂无本地更新记录' in page_text()
            panel.key(SimpleNamespace(keysym='Left'))
            assert panel.page == 'settings'
            campus.check_release = lambda: None
            panel.draw('home')
            activate(5)
            assert panel.page == 'updates' and '重新检查' in page_text()
            campus.release = ('v3.0.0', '', '', '示例更新说明')
            panel.draw('updates')
            assert '示例更新说明' in page_text() and 'v2.1.2' in page_text()
            with patch.dict(panel.update_page.__globals__, FROZEN=True):
                panel.draw('updates')
                assert '打开 GitHub 发布页' in page_text() and '下载并打开安装向导' in page_text()
                activate('recheck')
                assert panel.page == 'updates'
                activate(('release-page', campus.release))
                assert campus.messages.get_nowait() == ('tray', ('release-page', campus.release))
                panel.visible = True
            campus.release = None
            for page, action, target in [('home', 12, 'enable'), ('accounts', 17, 'add')]:
                panel.draw(page)
                activate(action)
                assert panel.page == target and campus.messages.empty()
                panel.key(SimpleNamespace(keysym='Escape'))
                assert panel.page == page and campus.messages.empty()
                activate(action)
                activate(('confirm-'+target, 0))
                assert campus.messages.get_nowait() == ('tray', ('confirm-'+target, 0))
                assert not panel.visible
                panel.visible = True
            # Stale confirmations cannot switch profiles or change another account's settings.
            with patch.object(campus.profiles, 'add') as add:
                for cmd in ('confirm-add', 'confirm-enable'):
                    app['Campus'].command(campus, (cmd, 1))
                    campus.locked = True
                    app['Campus'].command(campus, (cmd, 0))
                    campus.locked = False
                add.assert_not_called()

            # Use real Tk controls, never write to the current user's preferences.
            with patch.dict(app['Timetable'].__init__.__globals__, save_options=lambda _: None):
                campus.panel = panel
                campus.widget = app['Timetable'](campus)
                try:
                    campus.widget.refresh(campus.agenda, 0)
                    panel.draw('widget')
                    for command in [('widget-part', '考试'), ('widget-opacity', 80)]:
                        activate(command)
                        assert campus.messages.get_nowait() == ('tray', command)
                        app['Campus'].command(campus, command)
                        assert panel.page == 'widget' and panel.items[panel.current][0] == command
                    assert campus.options['alpha'] == .8 and campus.options['hidden'] == ['考试']
                    campus.widget.refresh(campus.agenda, 0)
                    activate('close')
                    assert not panel.visible
                finally:
                    campus.widget.root.destroy()
                    campus.widget = None
                    panel.visible = True
            panel.motion = True
            panel.draw('home')
            panel.highlight(0)
            assert panel.transitions
            panel.draw('accounts')
            assert not panel.transitions
            panel.motion = False
            for cancel in ('Escape', 'Return', 'space', 'click'):
                activate(11002)
                assert panel.page == 'remove' and campus.messages.empty()
                assert all(s in page_text() for s in ('账号 3', '不会注销学校账号', '将清除', '会保留'))
                assert '命令行' not in page_text()
                panel.highlight(1)  # Hovering over Delete must not change the default.
                if cancel == 'click':
                    activate('accounts')
                else:
                    panel.key(SimpleNamespace(keysym=cancel))
                assert panel.page == 'accounts' and campus.messages.empty()

            campus.profile = 1
            panel.draw('accounts')
            activate(11000)
            assert '命令行' in page_text()
            panel.key(SimpleNamespace(keysym='Tab'))
            assert panel.items[panel.remove_focus][0] == ('delete-profile', 0)
            assert panel.px(panel.items[1][1][3]) <= panel.canvas.canvasy(0) + panel.height
            panel.key(SimpleNamespace(keysym='Return'))
            kind, cmd = campus.messages.get_nowait()
            assert not panel.visible and kind == 'tray' and cmd == ('delete-profile', 0)
            panel.key(SimpleNamespace(keysym='Return'))
            assert campus.messages.empty()
            with patch.object(campus.profiles, 'remove') as remove:
                campus.locked = True
                app['Campus'].command(campus, cmd)
                campus.locked = False
                campus.profile = 0
                app['Campus'].command(campus, cmd)
                app['Campus'].command(campus, ('delete-profile', 99))
                remove.assert_not_called()
                campus.profile = 1
                app['Campus'].command(campus, cmd)
                remove.assert_called_once_with(0, 1)
            campus.profile = 0
            panel.visible = True
            panel.draw('settings')
            activate(15)
            assert panel.page == 'keys'
            activate(('edit', 1))
            panel.key(SimpleNamespace(keysym='u'))
            assert app['key_problems'](panel.keys, panel.busy) == ['重复','重复','占用','占用','']
            activate(('save', 0))
            assert panel.visible and campus.messages.empty()
            activate(('default', 0))
            activate(('disable', 2))
            activate(('edit', 3))
            panel.key(SimpleNamespace(keysym='f'))
            activate(('save', 0))
            assert campus.messages.get_nowait() == ('tray', ('save-keys', 'UK-FP'))
            panel.visible = True
            panel.draw('settings')
            panel.key(SimpleNamespace(keysym='Left'))
            assert panel.page == 'home'
            panel.key(SimpleNamespace(keysym='End'))
            action, bounds, *_ = panel.items[panel.current]
            top = panel.canvas.canvasy(0)
            assert action == 4 and top <= panel.px(bounds[1]) < panel.px(bounds[3]) <= top + panel.height
            panel.key(SimpleNamespace(keysym='Home'))
            panel.key(SimpleNamespace(keysym='Return'))
            assert panel.page == 'accounts'
            panel.key(SimpleNamespace(keysym='Escape'))
            assert not panel.visible and campus.messages.empty()
    finally:
        panel.root.destroy()


check_profiles()
check_tray_panel()
print('Tray layout, privacy, keyboard, command coverage and accessibility fallback passed.')

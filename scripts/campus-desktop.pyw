"""Optional Windows tray companion. Opt-in reminders use Windows per-user encryption."""
import ctypes
import socket
import secrets
import http.client
import datetime
import hashlib
import math
import queue
import tempfile
import urllib.request
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import threading
import time

import win32api
import win32con as wc
import win32event
import win32gui as gui
from win32com.client import Dispatch

FROZEN = bool(getattr(sys, 'frozen', False))
HOME = Path(sys.executable).parent if FROZEN else Path(__file__).resolve().parent
NAME = '成电校园'
PORT = 3721
EVENT = rf'Local\UestcCampusDesktop{PORT}'
WM_ICON = wc.WM_USER + 20
WM_BOOT = wc.WM_USER + 21


def app_browser():
    drive = Path(os.environ.get('SystemRoot', 'C:/Windows')).parent
    roots = [Path(os.environ.get(env, str(drive / default)))
             for env, default in [('ProgramFiles(x86)', 'Program Files (x86)'), ('ProgramFiles', 'Program Files')]]
    if os.environ.get('LOCALAPPDATA'):
        roots.append(Path(os.environ['LOCALAPPDATA']))
    browsers = [path / relative
                for path in roots
                for relative in ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe']]
    return next((p for p in browsers if p.is_absolute() and p.is_file()), None)


def settings():
    if FROZEN:
        runtime = Path(sys._MEIPASS) / 'runtime'
        return None, runtime / 'node.exe', runtime / 'dist/bin/uestc.js', app_browser()
    file = HOME / 'desktop.json'
    config = json.loads(file.read_text(encoding='utf-8')) if file.is_file() else {}
    git = Path(shutil.which('git.exe') or 'git')
    root = git.parent.parent
    if root.name.lower() in ('mingw64', 'mingw32'):
        root = root.parent
    bash = Path(config.get('bash') or root / 'bin/bash.exe')
    node = Path(config.get('node') or shutil.which('node.exe') or 'node')
    cli = Path(config.get('cli') or Path(os.environ['APPDATA']) / 'npm/node_modules/uestc-cli/dist/bin/uestc.js')
    for item in (bash, node, cli):
        if not item.is_absolute() or not item.is_file():
            raise RuntimeError('请检查桌面配置中的 Git Bash、Node 和 uestc-cli 路径。')
    return bash, node, cli, app_browser()


def window_dpi(hwnd):
    get_dpi = getattr(ctypes.windll.user32, 'GetDpiForWindow', None)
    return (get_dpi(ctypes.c_void_p(hwnd)) if get_dpi else 96) or 96


def icon_size(logical, dpi):
    # Pick a real ICO frame, rounding up for fractional display scales.
    pixels = (logical * dpi + 95) // 96
    frames = (16, 20, 24, 28, 30, 32, 36, 40, 42, 48, 60, 64, 72, 80, 96, 128, 256)
    return next((px for px in frames if px >= pixels), 256)


def icon_path():
    if FROZEN:
        return Path(sys._MEIPASS) / 'runtime/uestc.ico'
    local = HOME / 'uestc.ico'
    return local if local.is_file() else HOME / 'windows/uestc.ico'


def crest_image(root, size):
    # Tk reads PNGs directly from the existing multi-resolution ICO.
    import tkinter as tk
    import struct
    data = icon_path().read_bytes()
    try:
        count = struct.unpack_from('<H', data, 4)[0]
        frames = [struct.unpack_from('<B7xII', data, 6 + 16 * i) for i in range(count)]
        _, length, start = min(frames, key=lambda f: abs((f[0] or 256) - size))
    except struct.error as exc:
        raise ValueError('invalid campus icon') from exc
    return tk.PhotoImage(master=root, data=data[start:start+length], format='png')


def startup():
    return Path(Dispatch('WScript.Shell').SpecialFolders('Startup')) / 'UESTC Campus Tray.lnk'


def toggle_startup():
    shell = Dispatch('WScript.Shell')
    link = startup()
    target = Path(sys.executable) if FROZEN else Path(sys.executable).with_name('pythonw.exe')
    arguments = '--run' if FROZEN else '-I "' + str(Path(__file__).resolve()) + '"'
    if link.exists():
        current = shell.CreateShortcut(str(link))
        if Path(current.TargetPath) != target or current.Arguments != arguments:
            raise RuntimeError('启动目录存在同名快捷方式，未更改。')
        link.unlink()
        return
    shortcut = shell.CreateShortcut(str(link))
    shortcut.TargetPath = str(target)
    shortcut.Arguments = arguments
    shortcut.WorkingDirectory = str(HOME)
    shortcut.Description = NAME
    shortcut.Save()



RELEASES = 'https://api.github.com/repos/itknow666/uestc-cli/releases/latest'
ASSETS = 'https://github.com/itknow666/uestc-cli/releases/download/'
BEIJING = datetime.timezone(datetime.timedelta(hours=8))


def version_number(value):
    if not re.fullmatch(r'\d+\.\d+\.\d+', value):
        raise ValueError('invalid release')
    return tuple(map(int, value.split('.')))


def read_release(url, limit):
    req = urllib.request.Request(url, headers={'User-Agent': 'uestc-cli-desktop'})
    with urllib.request.urlopen(req, timeout=20) as response:
        if not response.geturl().startswith('https://'):
            raise ValueError('invalid URL')
        data = response.read(limit + 1)
        if len(data) > limit:
            raise ValueError('download limit')
        return data


def release_info(current):
    data = json.loads(read_release(RELEASES, 1024 * 1024))
    tag = data['tag_name']
    version = tag.removeprefix('v')
    if data.get('prerelease') or data.get('draft') or version_number(version) <= version_number(current):
        return None
    if tag != 'v' + version:
        raise ValueError('unexpected release tag')
    name = f'uestc-campus-{version}-windows-x64-setup.exe' if FROZEN else f'uestc-cli-{version}.tgz'
    url = ASSETS + tag + '/' + name
    asset = next(item for item in data['assets'] if item['browser_download_url'] == url)
    if not re.fullmatch('sha256:[0-9a-f]{64}', asset.get('digest') or ''):
        raise ValueError('no digest')
    return version, url, asset['digest'][7:], (data.get('body') or '无更新说明')[:1600]


def download_setup(info):
    version, url, digest, _ = info
    version_number(version)
    name = f'uestc-campus-{version}-windows-x64-setup.exe'
    if url != ASSETS + 'v' + version + '/' + name:
        raise ValueError('unexpected setup URL')
    content = read_release(url, 128 * 1024 * 1024)
    if hashlib.sha256(content).hexdigest() != digest:
        raise ValueError('invalid setup checksum')
    # Keep a single verified installer in the user's update cache.
    folder = Path(os.environ['LOCALAPPDATA']) / 'UestcCampus' / 'Updates'
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / 'CampusUpdate.exe'
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as tmp:
        temp = Path(tmp.name)
    try:
        temp.write_bytes(content)
        temp.replace(target)
    finally:
        temp.unlink(missing_ok=True)
    return target


def package_version(folder):
    package = json.loads((folder / 'package.json').read_text('utf-8'))
    if package['name'] != 'uestc-cli':
        raise ValueError('invalid package')
    return package['version']


def run_bash(bash, command, *values):
    return subprocess.run([str(bash), '--noprofile', '--norc', '-c', command, 'campus', *values],
                          cwd=HOME, creationflags=subprocess.CREATE_NO_WINDOW, check=True,
                          stdin=subprocess.DEVNULL, capture_output=True, timeout=75,
                          encoding='utf-8', errors='replace').stdout.strip()


def install_release(info):
    bash, node, cli, _ = settings()
    version, url, digest, _ = info
    folder = cli.parents[2]
    if folder.name != 'uestc-cli' or folder.parent.name != 'node_modules' or folder.resolve() != folder:
        raise ValueError('not a standalone install')
    root = run_bash(bash, 'cygpath -am "$(npm root -g)"')
    if Path(root).resolve() != folder.parent or version_number(version) <= version_number(package_version(folder)):
        raise ValueError('incompatible installation')
    content = read_release(url, 32 * 1024 * 1024)
    if hashlib.sha256(content).hexdigest() != digest:
        raise ValueError('invalid archive')
    workspace = Path(tempfile.mkdtemp(prefix='.campus-update-', dir=folder.parent))
    keep = False
    try:
        archive = workspace / 'release.tgz'
        archive.write_bytes(content)
        run_bash(bash, 'npm install --prefix "$1" --offline --ignore-scripts --no-fund --no-audit --no-save "$2"',
                 workspace.as_posix(), archive.as_posix())
        new = workspace / 'node_modules/uestc-cli'
        if package_version(new) != version:
            raise ValueError('mismatched version')
        manifest = json.loads((new / 'package.json').read_text('utf-8'))
        if manifest.get('dependencies'):
            raise ValueError('requires full install')

        def verify(base):
            output = run_bash(bash, 'exec "$1" "$2" --version', node.as_posix(),
                              (base / 'dist/bin/uestc.js').as_posix())
            if version not in output:
                raise ValueError('verification failed')
            run_bash(bash, 'exec "$1" "$2" ui --help', node.as_posix(), (base / 'dist/bin/uestc.js').as_posix())

        verify(new)
        backup = workspace / 'previous'
        keep = True
        folder.rename(backup)
        try:
            new.rename(folder)
            verify(folder)
        except Exception:
            if folder.exists():
                folder.rename(workspace / 'rejected')
            backup.rename(folder)
            keep = False
            raise
        # Retain the previous version until the new UI has started.
        return workspace
    finally:
        if not keep:
            shutil.rmtree(workspace, ignore_errors=True)


def restore_release(workspace):
    folder = settings_path(workspace)
    folder.rename(workspace / 'rejected')
    (workspace / 'previous').rename(folder)


def settings_path(workspace):
    if not workspace.name.startswith('.campus-update-') or not (workspace / 'previous/package.json').is_file():
        raise ValueError('invalid backup')
    return workspace.parent / 'uestc-cli'


def device_key(folder):
    import win32crypt
    path = folder / 'desktop-key.bin'
    if not path.exists():
        data = win32crypt.CryptProtectData(os.urandom(32), 'Campus vault', None, None, None, 1)
        with path.open('xb') as file:
            file.write(data)
    key = win32crypt.CryptUnprotectData(path.read_bytes(), None, None, None, 1)[1]
    if len(key) != 32:
        raise ValueError('invalid device key')
    return key.hex()


def preflight(bash, node, cli):
    """Diagnose startup before opening a window. Do not include paths or process output in errors."""
    if not node.is_file() or not cli.is_file():
        raise RuntimeError('找不到运行环境或控制台文件，请重新安装成电校园。')
    try:
        version = package_version(cli.parents[2])
        version_number(version)
        if bash:
            raw = run_bash(bash, 'exec "$1" --version', node.as_posix())
        else:
            raw = subprocess.run([str(node), '--version'], check=True, capture_output=True, timeout=8,
                                 creationflags=subprocess.CREATE_NO_WINDOW).stdout.decode().strip()
    except (ValueError, OSError, KeyError, subprocess.SubprocessError) as exc:
        raise RuntimeError('运行环境检查失败，请检查 Node.js 和控制台安装是否完整。') from exc
    match = re.fullmatch(r'v(\d+)\.\d+\.\d+', raw)
    if not match or int(match[1]) < 20:
        raise RuntimeError('成电校园需要 Node.js 20 或更高版本。请更新运行环境后重新打开。')
    if not (cli.parents[1] / 'ui' / 'server.js').is_file():
        raise RuntimeError('控制台安装不完整，请重新安装后再打开。')
    try:
        with tempfile.TemporaryFile(dir=HOME) as handle:
            handle.write(b'campus')
    except OSError as exc:
        raise RuntimeError('控制台配置目录不可写，请检查当前用户的权限和磁盘空间。') from exc


def free_port(preferred):
    for candidate in (preferred, 0):
        with socket.socket() as sock:
            try:
                sock.bind(('127.0.0.1', candidate))
                return sock.getsockname()[1]
            except OSError:
                continue
    raise RuntimeError('无法在本机分配监听端口')


def healthy(port):
    conn = http.client.HTTPConnection('127.0.0.1', port, timeout=3)
    try:
        conn.request('GET', '/api/session')
        response = conn.getresponse()
        return (response.status == 401 and
                json.loads(response.read(4096)).get('error', {}).get('kind') == 'security')
    except (OSError, ValueError, http.client.HTTPException):
        return False
    finally:
        conn.close()


def load_options():
    try:
        data = json.loads((HOME / 'window.json').read_text('utf-8'))
        return data if isinstance(data, dict) else {}
    except (ValueError, OSError):
        return {}


def save_options(options):
    temp = HOME / 'window.json.tmp'
    temp.write_text(json.dumps(options), 'utf-8')
    temp.replace(HOME / 'window.json')


class Agenda:
    def __init__(self, path=None):
        self.health = '登录检查中'
        self.enabled = self.adjusted = False
        self.leads = [15,120,1440]
        self.power = ''
        self.tasks = 0
        self.events = []
        self.balance = ''
        self.quiet = ('22:30', '07:30')
        self.seen = set()
        self.path = path
        self.owner = ''
        self.details = self.persist = self.received = False
        self.saved = None
        self.warning = ''

    def forget(self):
        self.saved = None
        if self.path:
            try:
                self.path.unlink(missing_ok=True)
            except OSError:
                self.warning = '未能清除本机提醒副本'

    def save(self):
        if not self.path or not self.persist:
            return
        raw = json.dumps(dict(owner=self.owner, events=self.events, quiet=self.quiet,
                              details=self.details, enabled=self.enabled, adjusted=self.adjusted,
                              leads=self.leads, seen=sorted(self.seen))).encode()
        if raw == self.saved:
            return
        temp = None
        try:
            import win32crypt
            sealed = win32crypt.CryptProtectData(raw, 'Campus reminders', None, None, None, 1)
            with tempfile.NamedTemporaryFile(dir=self.path.parent, delete=False) as f:
                temp = Path(f.name)
                f.write(sealed)
            os.replace(temp, self.path)
            self.saved = raw
            self.warning = ''
        except Exception:
            self.forget()
            self.warning = '提醒未能加密保存，仅本次运行有效'
        finally:
            if temp:
                try:
                    temp.unlink(missing_ok=True)
                except OSError:
                    pass

    def restore(self, owner):
        if not self.path or not self.path.is_file():
            return
        try:
            import win32crypt
            if self.path.stat().st_size > 128 * 1024:
                raise ValueError()
            raw = win32crypt.CryptUnprotectData(self.path.read_bytes(), None, None, None, 1)[1]
            data = json.loads(raw)
            if not owner or data['owner'] != owner:
                self.forget()
                return
            now = time.time()*1000
            data['events'] = [r for r in data['events'] if r[-1] > now]
            self.owner = owner
            self.seen = {tuple(k) for k in data['seen']}
            self.receive(dict(data, balance='', persist=True, health='active'))
        except Exception:
            self.forget()
            self.warning = '无法恢复提醒，请打开控制台同步'

    def receive(self, payload):
        if payload.get('startup') and self.received:
            return
        health = payload.get('health')
        if payload.get('reset') or health in ('expired', 'signed-out'):
            self.__init__(self.path)
            self.received = True
            self.forget()
        if health:
            self.health = {'active': '校园账号已登录', 'expired': '登录已过期，打开控制台扫码',
                           'signed-out': '尚未登录'}.get(health, '登录状态待确认')
        if payload.get('startup') and health == 'active':
            self.restore(payload.get('owner'))
        if 'events' not in payload or health in ('expired', 'signed-out'):
            return
        self.received = True
        if self.owner != payload.get('owner', ''):
            self.seen.clear()
        self.owner = payload.get('owner', '')
        self.details = payload.get('details', True)
        self.enabled = payload.get('enabled', True)
        self.adjusted = payload.get('adjusted', False)
        self.leads = payload.get('leads', self.leads)
        self.tasks = payload.get('tasks', 0)
        self.power = payload.get('power', '')
        self.persist = bool(self.owner and payload.get('persist') and health == 'active')
        # Legacy senders have four columns. Keep duplicate notices for distinct titles.
        self.replace_events([r if len(r) == 6 else [*r, r[2], r[1]] for r in payload['events']])
        self.quiet = payload['quiet']
        self.balance = payload['balance']
        if self.persist:
            self.save()
        else:
            self.forget()

    def replace_events(self, rows):
        # Browser and background sync derive different IDs for the same class.
        # Carry over delivered reminders one for one, retaining simultaneous events.
        keys = {(k, ts, lead, uid) for k, ts, _, lead, uid, _ in rows}
        delivered = self.seen & keys
        lost = self.seen - keys
        for key in sorted(keys - delivered):
            if key[0] not in ('上课', '考试'):
                continue
            previous = next((old for old in lost if old[:3] == key[:3]), None)
            if previous:
                lost.remove(previous)
                delivered.add(key)
        self.seen = delivered
        self.events = rows

    def rebuild(self, payload):
        if not self.owner or self.owner != payload.get('owner') or not (self.details or self.enabled):
            return False
        kinds = set(payload['tables'])
        if self.adjusted and '上课' in kinds:
            kinds.remove('上课')
            self.warning = '保留了手动调课，请打开控制台重新核对'
        rows = [r for r in self.events if r[0] not in kinds and r[5] > time.time()*1000]
        if kinds and payload.get('changes'):
            rows = [r for r in rows if r[0] != '出发']
        for k, ts, text, _, uid, end in payload['entries']:
            if k not in kinds:
                continue
            leads = self.leads[1:] if k == '考试' else self.leads[:1]
            for minutes in sorted(set(leads if self.enabled else [0])):
                rows.append([k,ts,text if self.details else '',minutes,uid,end])
        rows.sort(key=lambda r: r[1])
        top = [next((r for r in rows if r[0] == k), None) for k in ['考试','上课']]
        self.replace_events(([r for r in top if r] + [r for r in rows if r not in top])[:72])
        self.save()
        return True

    def upcoming(self, now):
        if not self.details:
            return []
        items = {}
        for k, ts, text, _, uid, end in self.events:
            if k in ('上课', '考试') and text and end > now:
                items[k, ts, uid] = (ts, end, k, text)
        return sorted(items.values())

    def labels(self):
        yield self.health
        if self.warning:
            yield self.warning
        now = time.time()*1000
        rows = self.upcoming(now)
        for kind in ('上课', '考试'):
            for ts, _, k, name in rows:
                if kind == k:
                    when = datetime.datetime.fromtimestamp(ts/1000, BEIJING).strftime('%m/%d %H:%M')
                    left = '进行中' if ts <= now else f'还有 {math.ceil((ts-now)/60000)} 分钟'
                    yield f'{kind}  {when}  {name} · {left}'
                    break
        if self.balance and self.details:
            yield '一卡通余额 ¥' + self.balance + ' · 上次刷新'

    def due(self, now):
        clock = datetime.datetime.fromtimestamp(now / 1000, BEIJING).strftime('%H:%M')
        start, end = self.quiet
        if (start <= clock < end) if start <= end else (clock >= start or clock < end):
            return []
        rows = {}
        for kind, ts, text, lead, uid, _ in self.events:
            key = (kind, ts, lead, uid)
            due = ts <= now < ts+3600000 if kind == '消息' else 0 < ts-now <= lead*60000
            if self.enabled and due and key not in self.seen:
                self.seen.add(key)
                label = text if self.details else ''
                rows[kind, ts, uid] = '消息中心 · 稍后提醒已到期' if kind == '消息' else f'{kind} · {math.ceil((ts-now)/60000)} 分钟后 {label}'
        if rows:
            self.save()
        return list(rows.values())


def reminder_text(rows):
    for count in range(min(len(rows), 5), 0, -1):
        tail = [f'另有 {len(rows)-count} 项，请打开控制台查看'] if count < len(rows) else []
        text = '\n'.join(rows[:count] + tail)
        if len(text.encode('utf-16-le')) <= 490:
            return text
    return f'共 {len(rows)} 项提醒，请打开控制台查看'


def widget_metrics(dpi, width, height):
    # Explicit pixel dimensions track the current monitor, including a lower-DPI secondary display.
    scale = min(3, max(1, dpi / 96), width / 370, height / 540)
    zoom = max(0.85, scale)
    return round(14 * zoom), round(316 * zoom), max(1, round(7 * zoom))


def tray_geometry(cursor, work, dpi, height):
    """Anchor above the tray and stay inside this monitor, including negative coordinates."""
    left, top, right, bottom = work
    scale = min(max(1, dpi / 96), 3, (right - left) / 332)
    gap = round(6 * scale)
    width = round(320 * scale)
    visible = min(round(height * scale), bottom - top - 2 * gap)
    x = max(left + gap, min(cursor[0] - width // 2, right - gap - width))
    y = max(top + gap, min(cursor[1] - visible, bottom - gap - visible))
    return x, y, width, visible, scale


def tray_preferences():
    """Use the native accessible menu for screen readers and system high contrast."""
    import winreg
    user = ctypes.windll.user32
    reader, motion = ctypes.c_int(), ctypes.c_int(1)
    size = 8 + ctypes.sizeof(ctypes.c_void_p)
    contrast = (ctypes.c_uint * 4)(size)
    user.SystemParametersInfoW(0x0046, 0, ctypes.byref(reader), 0)  # SPI_GETSCREENREADER
    user.SystemParametersInfoW(0x0042, size, contrast, 0)  # SPI_GETHIGHCONTRAST
    user.SystemParametersInfoW(0x1002, 0, ctypes.byref(motion), 0)  # SPI_GETMENUANIMATION
    dark = False
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER,
                            r'Software\Microsoft\Windows\CurrentVersion\Themes\Personalize') as key:
            dark = not winreg.QueryValueEx(key, 'AppsUseLightTheme')[0]
    except OSError:
        pass
    return bool(reader.value or contrast[1] & 1), dark, bool(motion.value)


def tray_status(campus):
    """Never surface saved activity or a balance in a different mode or while locked."""
    if campus.locked or campus.masked:
        return '隐私模式', 'sub', []
    if campus.mode:
        return ('演示模式' if campus.mode == '--demo' else '离线查看'), 'purple', []
    status, *lines = campus.agenda.labels()
    if campus.sync_label:
        lines.insert(0, campus.sync_label)
    if status == '校园账号已登录':
        return '已登录', 'green', lines
    if status.startswith('登录已过期'):
        return '登录已过期', 'amber', lines
    return status, 'sub' if status == '登录检查中' else 'amber', lines


DEFAULT_KEYS = 'UKTEP'
KEY_ACTIONS = ('', 'find', 'today', 'exams', 'privacy')
KEY_LABELS = ('打开成电校园', '全局搜索', '今日日程', '考试安排', '隐私模式')


def profile_name(index):
    return '主账号' if not index else f'账号 {index+1}'


def profile_args(index):
    return ['--profile', f'campus{index+1}'] if index else []


def profile_command(index):
    # Preserve the original native menu command IDs for the three old profiles.
    return 7 + index if index < 3 else 100 + index


def forget_login(index):
    bash, node, cli, _ = settings()
    args = ['auth', 'forget-local', *profile_args(index)]
    if bash:
        run_bash(bash, 'exec "$@"', node.as_posix(), cli.as_posix(), *args)
    else:
        subprocess.run([str(node), str(cli), *args], cwd=HOME, check=True, capture_output=True,
                       stdin=subprocess.DEVNULL, timeout=15, creationflags=subprocess.CREATE_NO_WINDOW)


class Profiles:
    """Stable local slots. Never reuse a removed slot's cache, port or reminders."""
    def __init__(self, folder):
        self.folder = folder
        self.path = folder / 'profiles.json'
        self.ids = [0, 1, 2]
        self.next_id = 3
        if self.path.exists():
            data = json.loads(self.path.read_text('utf-8'))
            ids, next_id = data['profiles'], data['next']
            if not (type(next_id) is int and 3 <= next_id <= 9999 and isinstance(ids, list) and ids and
                    all(type(i) is int and 0 <= i < next_id for i in ids) and ids == sorted(set(ids))):
                raise ValueError('账号列表格式错误')
            self.ids, self.next_id = ids, next_id
        self.known = {}
        for index in self.ids:
            try:
                import win32crypt
                file = self.identity_file(index)
                if file.stat().st_size <= 4096:
                    data = json.loads(win32crypt.CryptUnprotectData(file.read_bytes(), None, None, None, 1)[1])
                    if data['index'] == index and re.fullmatch('[a-f0-9]{64}', data['identity']):
                        self.known[index] = (data['owner'], data['identity'])
            except Exception:
                # A missing record or a different Windows user is unverified.
                continue

    def save(self, ids, next_id):
        persist_option(self.path, json.dumps(dict(profiles=ids, next=next_id)))
        self.ids, self.next_id = ids, next_id

    def add(self):
        index = self.next_id
        if index >= 9999:
            raise ValueError('已达账号数量上限')
        self.save([*self.ids, index], index + 1)
        return index

    def remove(self, index, current):
        if index not in self.ids or index == current:
            raise ValueError('请先切换到其他账号')
        forget_login(index)
        self.identity_file(index).unlink(missing_ok=True)
        (self.folder / (f'agenda-{index}.bin' if index else 'agenda.bin')).unlink(missing_ok=True)
        (self.folder / f'background-{index}.enabled').unlink(missing_ok=True)
        self.known.pop(index, None)
        self.save([i for i in self.ids if i != index], self.next_id)

    def identity_file(self, index):
        return self.folder / f'identity-{index}.bin'

    def observe(self, index, payload):
        if index not in self.ids:
            return
        owner = payload.get('owner')
        value = payload.get('identity')
        prev = self.known.get(index)
        if (payload.get('reset') or payload.get('health') == 'signed-out' or value == '' or
                (prev and owner and prev[0] != owner)):
            self.known.pop(index, None)
            self.identity_file(index).unlink(missing_ok=True)
        if (not owner or not isinstance(value, str) or not re.fullmatch('[a-f0-9]{64}', value)
                or self.known.get(index) == (owner, value)):
            return
        import win32crypt
        raw = json.dumps(dict(index=index, owner=owner, identity=value)).encode()
        sealed = win32crypt.CryptProtectData(raw, 'Campus profile', None, None, None, 1)
        file = self.identity_file(index)
        temp = file.with_suffix('.tmp')
        temp.write_bytes(sealed)
        temp.replace(file)
        self.known[index] = (owner, value)

    def matches(self):
        groups = {}
        for i, (_, digest) in self.known.items():
            groups.setdefault(digest, []).append(i)
        return {i: min(j for j in group if j != i) for group in groups.values() if len(group) > 1 for i in group}

    def summary(self):
        duplicate = self.matches()
        waiting = len(self.ids) - len(self.known)
        result = f'{len(duplicate)} 个账号重复' if duplicate else ('未发现重复' if len(self.known) > 1 else '资料不足')
        return result + (f' · {waiting} 个待核验' if waiting else ' · 已全部核验')


def key_problems(keys, busy):
    return ['' if key == '-' else '重复' if keys.count(key) > 1 else '占用' if key in busy else ''
            for key in keys]


class TrayPanel:
    """DPI-aware tray flyout. All real actions go through Campus.command."""
    profile_colors = (('purple', 'lilac'), ('blue', 'sky'), ('green', 'mint'))
    palettes = (
        dict(bg='#ffffff', wash='#efecff', text='#19213b', sub='#596580', rule='#e6e9f4', hover='#f2f4fb',
             soft='#f6f7fc', action='#6755df', active='#5042c3', purple='#5042c3', lilac='#efecff',
             blue='#2966ba', sky='#e6f3ff', green='#137d69', mint='#e0f8ef', amber='#ad6800',
             sun='#fff4d6', red='#c83453', off='#8792ab', rose='#ffe9ef', danger='#c83453', pressed='#ad2643'),
        dict(bg='#202336', wash='#2e2b4e', text='#f1f3ff', sub='#b4bedb', rule='#393f5a', hover='#323750',
             soft='#2b3046', action='#6755df', active='#7968eb', purple='#a99aff', lilac='#2e2b4e',
             blue='#99c8ff', sky='#1e3454', green='#6ce0be', mint='#183a38', amber='#ffd37a',
             sun='#3e321f', red='#ff94a8', off='#697493', rose='#442537', danger='#c83453', pressed='#ad2643')
    )
    # Segoe Fluent Icons and its Windows 10 counterpart share these code points.
    icons = dict(calendar='\ue787', sync='\ue895', settings='\ue713', update='\ue72c',
                 restart='\ue777', exit='\ue7e8', keyboard='\ue765', back='\ue72b', next='\ue76c',
                 account='\ue77b', offline='\ue753', demo='\ue768', pin='\ue718', check='\ue73e',
                 login='\ue8a7', history='\ue81c', startup='\ue7e8', info='\ue946', open='\ue8a7',
                 down='\ue70d', alert='\ue7ba', school='\ue7be', trash='\ue74d', add='\ue710',
                 find='\ue721', exam='\ue8a5', lock='\ue72e', clear='\ue711')

    def __init__(self, campus):
        import tkinter as tk
        from tkinter import font
        self.campus = campus
        self.visible = False
        self.motion = False
        self.root = root = tk.Tk()
        root.withdraw()
        root.title(NAME + ' · 快捷菜单')
        root.overrideredirect(True)
        root.attributes('-topmost', True)
        self.canvas = tk.Canvas(root, bd=0, highlightthickness=0, takefocus=1,
                                yscrollcommand=self.scroll_indicator)
        self.canvas.pack(fill='both', expand=True)
        root.update_idletasks()
        self.hwnd = gui.GetParent(root.winfo_id()) or root.winfo_id()
        self.font = 'Segoe Fluent Icons' if 'Segoe Fluent Icons' in font.families(root) else 'Segoe MDL2 Assets'
        self.fade = None
        self.transitions = {}
        self.logo = None
        self.canvas.bind('<Motion>', lambda e: self.highlight(self.hit(e)))
        self.canvas.bind('<Leave>', lambda e: self.highlight(None))
        self.canvas.bind('<ButtonPress-1>', self.press)
        # A second click on a list trash icon must not confirm a new page underneath.
        self.canvas.bind('<Double-ButtonPress-1>', lambda e: self.press(e) if self.page not in ('remove', 'add', 'enable') else None)
        self.canvas.bind('<ButtonRelease-1>', self.release)
        self.canvas.bind('<MouseWheel>', self.scroll)
        root.bind('<KeyPress>', self.key)

    def px(self, units):
        return round(units * self.scale)

    def rect(self, left, top, right, bottom, radius, color):
        # Tk's smoothed corners pass inside the control points.
        r = min(radius * 1.65, (right-left)/2, (bottom-top)/2)
        points = (left+r, top, right-r, top, right, top, right, top+r,
                  right, bottom-r, right, bottom, right-r, bottom, left+r, bottom,
                  left, bottom, left, bottom-r, left, top+r, left, top)
        return self.canvas.create_polygon(*map(self.px, points), smooth=True, splinesteps=16,
                                          fill=self.colors[color], outline='')

    def text(self, x, y, value, size=14, color='text', anchor='w', bold=False, width=0, icon=False):
        family = self.font if icon else 'Microsoft YaHei UI'
        return self.canvas.create_text(self.px(x), self.px(y), text=self.icons[value] if icon else value,
            anchor=anchor, font=(family, -self.px(size), 'bold' if bold else 'normal'),
            fill=self.colors.get(color, color), width=self.px(width))

    def glyph(self, x, y, name, color='sub', size=16):
        self.text(x, y, name, size, color, 'center', icon=True)

    def wash(self):
        start, end = (bytes.fromhex(self.colors[k][1:]) for k in ('wash', 'soft'))
        for y in range(0, 86, 2):
            color = '#' + bytes(round(a+(b-a)*y/86) for a, b in zip(start, end)).hex()
            self.canvas.create_rectangle(0, self.px(y), self.px(320), self.px(y+2), fill=color, outline='')

        if self.page == 'remove':
            return
        # The flight path repeats the campus banner on the desktop.
        self.canvas.create_line(*map(self.px, (161, 2, 172, 19, 202, 18, 191, 6, 176, 24, 201, 45, 242, 34, 320, 2)),
                                smooth=True, dash=(self.px(3), self.px(4)), fill=self.colors['off'])
        for x, y, r, color in [(171, 32, 3, 'action'), (205, 12, 3, 'blue'), (211, 49, 2, 'green')]:
            self.canvas.create_polygon(*map(self.px, (x, y-r*2, x+r/2, y-r/2, x+r*2, y, x+r/2, y+r/2,
                                                       x, y+r*2, x-r/2, y+r/2, x-r*2, y, x-r/2, y-r/2)),
                                       fill=self.colors[color], outline='')

    def crest(self):
        import tkinter as tk
        try:
            self.logo = crest_image(self.root, self.px(40))
            self.canvas.create_image(self.px(36), self.px(36), image=self.logo)
        except (tk.TclError, OSError, ValueError):
            self.glyph(36, 36, 'school', 'purple', 30)

    def button(self, action, x, y, width, height, base='bg', hover='hover'):
        bg = self.rect(x, y, x+width, y+height, 10, base)
        self.items.append((action, (x, y, x+width, y+height), bg, base, hover))

    def group(self, label, rows):
        self.text(20, self.y+14, label, 12, 'sub', bold=True)
        self.y += 28
        self.rect(12, self.y, 308, self.y+44*rows+6, 15, 'bg')
        self.y += 3

    def row(self, action, label, icon, color='purple', hint='', checked=None):
        y = self.y + 22
        selected = action in (10, 11) and action == self.active
        self.button(action, 15, self.y+1, 290, 42, 'lilac' if selected else 'bg')
        tint = {'purple':'lilac', 'blue':'sky', 'green':'mint', 'amber':'sun'}[color]
        self.rect(22, y-14, 50, y+14, 8, tint)
        self.glyph(36, y, icon, color)
        self.text(61, y, label, 14, 'purple' if selected else 'text', bold=selected)
        if checked is not None:
            self.canvas.create_line(*map(self.px, (272, y, 288, y)), capstyle='round', width=self.px(20),
                                    fill=self.colors['action' if checked else 'off'])
            x = 288 if checked else 272
            self.canvas.create_oval(*map(self.px, (x-7, y-7, x+7, y+7)), fill='white', outline='')
        elif hint:
            tone, tint = ('green', 'mint') if hint == '已是最新' else (color, tint)
            badge = self.text(289, y, hint, 12, tone, 'e')
            left = self.canvas.bbox(badge)[0]/self.scale
            self.canvas.tag_lower(self.rect(left-6, y-12, 297, y+12, 10, tint), badge)
        elif isinstance(action, str) or action in (5, 13, 15, 16) or (isinstance(action, tuple) and action[0] == 'release-page'):
            self.glyph(292, y, 'next', size=12)
        elif action in range(7,12) and self.active == action:
            self.glyph(290, y, 'check', 'purple')
        self.y += 44

    def line(self):
        self.canvas.create_line(self.px(17), self.px(self.y+5), self.px(303),
                                self.px(self.y+5), fill=self.colors['rule'])
        self.y += 11

    def home(self):
        c = self.campus
        status, tone, lines = tray_status(c)
        self.crest()
        self.text(67, 24, NAME, 17, bold=True)
        self.canvas.create_oval(*map(self.px, (68,44,75,51)), fill=self.colors[tone], outline='')
        self.text(81, 47, status, 12, tone)
        self.button('accounts', 220, 19, 84, 33, 'bg', 'lilac')
        self.text(253, 35, profile_name(c.profile), 12, 'purple', 'center', True)
        self.glyph(288, 36, 'down', 'purple', 11)
        self.button(1, 16, 70, 288, 42, 'action', 'active')
        self.glyph(38, 91, 'open', 'white')
        self.text(57, 91, '打开控制台登录' if status in ('登录已过期', '尚未登录')
                  else '打开成电校园', 14, 'white', bold=True)
        if 31 in c.hotkeys:
            self.rect(201, 79, 294, 103, 7, 'active')
            self.text(248, 91, 'Ctrl + Alt + ' + c.options.get('keys', 'UKTEP')[0], 11, 'white', 'center', True)
        else:
            self.glyph(282, 91, 'next', 'white', 13)
        self.y = 120
        if c.key_error:
            self.button(15, 16, self.y, 288, 36, 'sun', 'hover')
            self.glyph(33, self.y+18, 'alert', 'amber', 14)
            self.text(47, self.y+18, '快捷键冲突', 12, 'amber', bold=True)
            self.text(272, self.y+18, c.key_error.split(' · ')[-1], 12, 'amber', 'e')
            self.glyph(289, self.y+18, 'next', 'amber', 11)
            self.y += 42
        self.group('桌面与同步', 3 if lines else 2)
        if lines:
            self.row('details', '校园动态', 'info', 'amber' if c.agenda.warning else 'blue',
                     '有提醒' if c.agenda.warning else str(len(lines))+' 条')
        self.row(6, '桌面课表', 'calendar', 'blue', checked=bool(c.widget and c.widget.root.state() == 'normal'))
        self.row(12, '启动同步与后台检查', 'sync', 'green', checked=c.sync_option().is_file())
        self.y += 8
        self.group('应用管理', 2)
        self.row('settings', '更多设置', 'settings')
        update = ('正在更新' if c.installing else '检查中…' if c.checking else
                  '新版本 ' + c.release[0] if c.release else
                  '已是最新' if c.release_label.startswith('已是') else
                  '点击重试' if c.release_label.startswith('暂时') else '')
        self.row(5, '检查更新', 'update', 'blue', update)
        self.y += 14
        for left, action, icon, title, tone in [(12, 3, 'restart', '重启控制台', 'sub'), (165, 4, 'exit', '退出', 'red')]:
            self.button(action, left, self.y+3, 143, 35, 'bg' if action == 3 else 'rose', 'lilac' if action == 3 else 'hover')
            pos = left + (27 if action == 3 else 47)
            self.glyph(pos, self.y+20, icon, tone, 14)
            self.text(pos+15, self.y+20, title, 13, tone)
        self.y += 42

    def accounts(self):
        c = self.campus
        book = c.profiles
        duplicates = book.matches()
        self.active = {'--offline':10, '--demo':11}.get(c.mode)
        self.text(18, self.y+12, book.summary(), 12, 'amber' if duplicates else 'sub')
        self.button(18, 224, self.y-2, 79, 29, 'lilac')
        self.text(263, self.y+12, '检查重复', 12, 'purple', 'center', True)
        self.y += 36
        for i in book.ids:
            current = i == c.profile
            y = self.y + 27
            tone, tint = self.profile_colors[i % len(self.profile_colors)]
            self.button(profile_command(i), 10, self.y+1, 300 if current else 254, 51,
                        'lilac' if current else 'bg', 'sky' if current else 'hover')
            self.rect(19, y-16, 51, y+16, 10, 'bg' if current else tint)
            self.glyph(35, y, 'account', tone, 18)
            self.text(62, y-9, profile_name(i), 14, bold=True)
            match = i in duplicates
            note = ('与' + profile_name(duplicates[i]) + '重复' if match else
                    '已核验' if i in book.known else '待核验 · 登录后刷新资料')
            self.text(62, y+11, note, 11, 'amber' if match else 'green' if i in book.known else 'sub')
            if current:
                self.text(268, y, '当前使用' if not c.mode else '返回在线', 12, 'purple', 'e')
                self.glyph(288, y, 'check' if not c.mode else 'next', 'purple', 14)
            else:
                self.button(11000+i, 265, y-18, 39, 36, 'bg', 'rose')
                self.glyph(284, y, 'trash', 'red', 15)
            self.y += 56
        self.button(17, 12, self.y+5, 296, 37, 'action', 'active')
        self.glyph(123, self.y+24, 'add', 'white', 14)
        self.text(140, self.y+24, '添加账号', 14, 'white', bold=True)
        self.y += 48
        self.group('临时模式', 2)
        self.row(10, '离线查看', 'offline', 'blue')
        self.row(11, '演示模式', 'demo', 'amber')

    def remove_confirmation(self, index):
        tone, tint = self.profile_colors[index % len(self.profile_colors)]

        def dot(x, y, r, color):
            return self.canvas.create_oval(*map(self.px, (x-r, y-r, x+r, y+r)),
                                           fill=self.colors[color], outline='', tags='portrait')

        # Keep the account colour from the list and animate only the illustration.
        portrait = dot(160, 49, 34, 'bg')
        dot(160, 49, 30, tint)
        self.canvas.addtag_withtag('portrait', self.text(160, 48, 'account', 30, tone, 'center', icon=True))
        dot(183, 69, 15, 'bg')
        dot(183, 69, 12, 'danger')
        self.canvas.addtag_withtag('portrait', self.text(183, 69, 'trash', 13, 'white', 'center', icon=True))
        for x, y, r, color in [(110, 36, 4, 'off'), (101, 58, 2, 'purple'), (214, 53, 3, 'green')]:
            dot(x, y, r, color)
        self.canvas.create_polygon(*map(self.px, (204, 20, 206, 27, 213, 29, 206, 31,
                                                  204, 38, 202, 31, 195, 29, 202, 27)),
                                   fill='#f6b54b', outline='', tags='portrait')
        if self.motion:
            self.lift_portrait(portrait, time.monotonic(), 0)
        self.text(160, 107, f'从本机删除「{profile_name(index)}」？', 18, 'text', 'center', True)
        self.text(160, 134, '仅影响这台电脑，不会注销学校账号', 13, 'sub', 'center')
        self.rect(16, 158, 304, 292, 16, 'bg')
        self.rect(30, 224, 290, 225, 0, 'rule')
        for y, icon, color, fill, title, detail in [
                (191, 'trash', 'red', 'rose', '将清除', '登录、设备指纹、核验标记和桌面提醒'),
                (258, 'lock', 'green', 'mint', '会保留', '历史缓存、加密备份和问答设置')]:
            self.rect(28, y-17, 62, y+17, 10, fill)
            self.glyph(45, y, icon, color, 17)
            self.text(73, y-11, title, 14, color, bold=True)
            self.text(73, y+12, detail, 12, 'sub')
        self.y = 310
        if index == 0:
            self.rect(16, 304, 304, 346, 10, 'sun')
            self.glyph(35, 325, 'info', 'amber')
            self.text(51, 325, '主账号和命令行会同时退出登录', 12, 'amber')
            self.y = 362
        self.button('accounts', 16, self.y, 132, 42, 'bg', 'lilac')
        self.text(82, self.y+21, '取消', 14, 'purple', 'center', True)
        self.button(('delete-profile', index), 160, self.y, 144, 42, 'danger', 'pressed')
        self.glyph(197, self.y+21, 'trash', 'white', 16)
        self.text(213, self.y+21, '确认删除', 14, 'white', bold=True)
        self.y += 48
        self.focus_remove(0)

    def lift_portrait(self, portrait, start, previous):
        if not self.visible or not self.canvas.type(portrait):
            return
        offset = self.px(9 * max(0, 1 - (time.monotonic()-start)/0.18)**3)
        self.canvas.move('portrait', 0, offset-previous)
        if offset:
            self.root.after(15, self.lift_portrait, portrait, start, offset)

    def focus_remove(self, selected):
        # Pointer hover must never turn Enter into confirmation.
        self.remove_focus = selected
        self.canvas.delete('remove-focus')
        left, top, right, bottom = self.items[selected][1]
        ring = self.rect(left-3, top-3, right+3, bottom+3, 13, 'bg')
        color = self.colors['red' if selected else 'purple']
        self.canvas.itemconfigure(ring, tags='remove-focus', fill='', outline=color, width=self.px(1.5))

    def duplicate_report(self):
        book = self.campus.profiles
        matches = book.matches()
        tone = 'amber' if matches else 'green' if len(book.known) > 1 else 'blue'
        self.rect(16, self.y, 304, self.y+66, 12, {'amber':'sun', 'green':'mint', 'blue':'sky'}[tone])
        self.text(30, self.y+20, book.summary(), 15, tone, bold=True)
        self.text(30, self.y+44, '按最近核验的学号和姓名一起比对', 12, tone)
        self.y += 75
        for i in book.ids:
            status, color = ('与' + profile_name(matches[i]) + '重复', 'amber') if i in matches else (
                ('已核验', 'green') if i in book.known else ('待核验', 'sub'))
            self.rect(16, self.y, 304, self.y+39, 10, 'bg')
            self.glyph(31, self.y+20, 'account', 'purple')
            self.text(50, self.y+20, profile_name(i), 14)
            self.text(295, self.y+20, status, 13, color, 'e')
            self.y += 43
        self.line()
        self.text(18, self.y+14, '待核验账号请登录后刷新数据。', 12, 'sub')
        self.text(18, self.y+34, '请切换到其他账号后，再删除当前账号。', 12, 'sub')
        self.y += 48

    def shortcuts(self):
        self.text(18, self.y+12, '点击组合键后按字母，按删除键停用', 12, 'sub')
        self.y += 32
        issues = key_problems(self.keys, self.busy)
        for i, (label, key) in enumerate(zip(KEY_LABELS, self.keys)):
            y = self.y + 25
            editing = self.editing == i
            color = 'amber' if issues[i] else 'purple' if editing else 'text'
            self.button(('edit', i), 10, y-23, 253, 46, 'lilac' if editing else 'bg')
            self.glyph(28, y, ('school','find','calendar','exam','lock')[i],
                       ('purple', 'blue', 'green', 'amber', 'purple')[i])
            self.text(45, y, label, 13, color, bold=editing)
            if editing or key == '-':
                self.text(245, y, '请按字母…' if editing else '已停用', 12, 'purple' if editing else 'sub', 'e')
            else:
                for x, w, val in [(139,37,'Ctrl'), (190,30,'Alt'), (234,23,key)]:
                    self.rect(x, y-13, x+w, y+13, 6, 'sun' if issues[i] else 'soft')
                    self.text(x+w/2, y, val, 12, color, 'center', True)
                    if x != 234:
                        self.text(x+w+7, y, '+', 11, 'sub', 'center')
            self.button(('disable', i), 265, y-17, 39, 34)
            self.glyph(284, y, 'clear' if key != '-' else 'add', 'amber' if issues[i] else 'sub', 15)
            self.y += 50
        self.line()
        conflict = '、'.join(dict.fromkeys(k + ' ' + issue for k, issue in zip(self.keys, issues) if issue))
        notice = self.text(17, self.y+4, conflict or 'Ctrl + Alt 固定，保存后立即生效', 12,
                           'amber' if conflict else 'sub', 'nw', width=286)
        self.y = math.ceil(self.canvas.bbox(notice)[3]/self.scale)+14
        for action, x, w, label in [('default', 15, 99, '恢复默认'), ('cancel', 122, 77, '取消'), ('save', 207, 97, '保存')]:
            primary = action == 'save' and not conflict
            self.button((action, 0), x, self.y, w, 38, 'action' if primary else 'bg', 'active' if primary else 'hover')
            self.text(x+w/2, self.y+19, label, 13, 'white' if primary else 'sub', 'center', True)
        self.y += 43

    def edit_key(self, action, i):
        if action == 'cancel':
            self.draw(self.previous_page)
            return
        if action == 'save':
            if not any(key_problems(self.keys, self.busy)):
                self.hide()
                self.campus.messages.put(('tray', ('save-keys', ''.join(self.keys))))
            return
        if action == 'edit' or (action == 'disable' and self.keys[i] == '-'):
            self.editing = i
        else:
            self.editing = None
            if action == 'default':
                self.keys = list(DEFAULT_KEYS)
            else:
                self.keys[i] = '-' if action == 'disable' else action
            self.busy = self.campus.busy_keys(self.keys)
        self.draw('keys')
        self.ensure_visible(1+i*2 if action != 'default' else 0)


    def notes(self, lines, icon='info', tone='blue', tint='sky'):
        for line in lines:
            y = self.y
            item = self.text(56, y+12, line, 13, width=233, anchor='nw')
            bottom = max(y+50, math.ceil(self.canvas.bbox(item)[3]/self.scale)+12)
            card = self.rect(13, y, 307, bottom, 13, 'bg')
            self.canvas.tag_lower(card, item)
            self.rect(21, y+11, 49, y+39, 9, tint)
            self.glyph(35, y+25, icon, tone, 15)
            self.y = bottom+6

    def confirmation(self):
        add = self.page == 'add'
        if add:
            self.notes(['请先保存正在编辑的内容。\n继续后将切换到新账号。'], 'account', 'purple', 'lilac')
            self.notes(['在新窗口中选择「微信登录」，\n完成学校验证。'], 'login', 'green', 'mint')
        else:
            self.notes(['启动时自动同步课表和考表'], 'calendar')
            self.notes(['运行期间每 30 分钟检查一次\n成绩和校园通知'], 'sync', 'green', 'mint')
            self.text(18, self.y+14, '仅对' + profile_name(self.campus.profile) + '生效，启用后将重启控制台。', 12, 'sub')
            self.y += 29
        self.y += 9
        self.button(self.back_page(), 16, self.y, 132, 42, 'bg', 'lilac')
        self.text(82, self.y+21, '取消', 14, 'purple', 'center', True)
        self.button(('confirm-'+self.page, self.campus.profile), 160, self.y, 144, 42, 'action', 'active')
        self.text(232, self.y+21, '切换并添加' if add else '开启同步', 14, 'white', 'center', True)
        self.y += 48

    def update_page(self):
        c = self.campus
        self.notes([f'当前版本  v{c.current_version}  ·  ' + ('Windows 独立版' if FROZEN else '脚本版')], 'info')
        if c.installing or c.checking:
            self.notes(['正在下载并校验…' if c.installing else '正在检查新版本…'], 'sync')
            return
        if c.release:
            self.notes(['发现新版本 ' + c.release[0]], 'update', 'green', 'mint')
            self.notes([c.release[3]], 'history', 'purple', 'lilac')
            label = '下载并打开安装向导' if FROZEN else '查看安装确认'
            action = ('review-update', c.release)
        else:
            self.notes([c.release_label.split(' · ')[0]], 'update', 'blue', 'sky')
            label, action = '重新检查', 5
        self.button(action, 13, self.y+4, 294, 39, 'action', 'active')
        self.text(160, self.y+23, label, 14, 'white', 'center', True)
        self.y += 46
        if c.release:
            self.row('recheck', '重新检查', 'sync', 'blue')
            if FROZEN:
                self.row(('release-page', c.release), '打开 GitHub 发布页', 'open')

    def widget_options(self):
        widget = self.campus.widget
        self.group('显示内容', len(widget.flags))
        icons = {'上课':('calendar','blue'), '考试':('exam','amber'), '用电':('startup','purple'),
                 '余额':('account','green'), '班车':('history','blue'), '待办':('check','green')}
        for name, flag in widget.flags.items():
            self.row(('widget-part', name), name, *icons[name], checked=bool(flag.get()))
        self.y += 12
        self.text(20, self.y+14, '不透明度', 12, 'sub', bold=True)
        self.y += 29
        for i, percent in enumerate((65, 80, 90, 100)):
            x = 12 + 76*i
            selected = widget.opacity.get() == percent
            self.button(('widget-opacity', percent), x, self.y, 68, 37,
                        'action' if selected else 'bg', 'active' if selected else 'lilac')
            self.text(x+34, self.y+18, f'{percent}%', 13, 'white' if selected else 'sub', 'center', True)
        self.y += 44

    def section(self):
        c = self.campus
        self.button(self.back_page(), 10, 10, 38, 36, 'bg', 'lilac')
        self.glyph(29, 28, 'clear' if self.page == 'widget' else 'back', 'purple')
        title = {'accounts':'账号与模式', 'settings':'更多设置', 'details':'校园动态',
                 'keys':'全局快捷键', 'check':'账号查重', 'history':'更新记录', 'widget':'桌面课表',
                 'add':'添加账号', 'enable':'开启同步', 'updates':'检查更新'}[self.page]
        self.text(60, 28, title, 16, bold=True)
        self.y = 54
        if self.page == 'widget':
            self.widget_options()
        elif self.page == 'accounts':
            self.accounts()
        elif self.page == 'check':
            self.duplicate_report()
        elif self.page == 'keys':
            self.shortcuts()
        elif self.page in ('add', 'enable'):
            self.confirmation()
        elif self.page == 'updates':
            self.update_page()
        elif self.page == 'history':
            try:
                history = (HOME / 'update-history.log').read_text('utf-8').splitlines()
            except FileNotFoundError:
                history = []
            except (OSError, UnicodeError):
                history = ['暂时无法读取更新记录']
            self.notes(reversed(history[-30:]) if history else ['暂无本地更新记录'], 'history', 'purple', 'lilac')
        elif self.page == 'settings':
            self.group('启动与显示', 2)
            self.row(2, '开机自动启动', 'startup', 'green', checked=startup().exists())
            self.row(14, '课表与考试倒计时置顶', 'pin', 'blue',
                     checked=bool(c.widget.root.attributes('-topmost') if c.widget else c.options.get('pin')))
            self.y += 8
            self.group('控制台', 3)
            self.row(15, '自定义全局快捷键', 'keyboard')
            self.row(16, '重新授权本机窗口', 'login', 'blue')
            self.row(13, '更新与回退记录', 'history', 'amber')
        else:
            status, tone, lines = tray_status(c)
            self.text(20, self.y+16, status, 13, tone, bold=True)
            self.y += 37
            self.notes(lines or ['暂无校园动态'])

    def show(self, cursor, work, dpi, dark, motion, page='home'):
        self.anchor = (cursor, work, dpi)
        self.scale = tray_geometry(*self.anchor, 1)[4]
        self.colors = self.palettes[int(dark)]
        self.motion = motion
        self.visible = True
        self.root.attributes('-alpha', 0.25 if motion else 1.0)
        self.draw(page)
        self.root.deiconify()
        self.root.lift()
        # Windows can decline activation when another window just took focus.
        ctypes.windll.user32.SetForegroundWindow(ctypes.c_void_p(self.hwnd))
        self.canvas.focus_force()
        self.foreground = gui.GetForegroundWindow()
        if motion:
            self.appear(time.monotonic())

    def appear(self, start, depth=0.75):
        progress = min(1, (time.monotonic()-start)/0.12)
        self.root.attributes('-alpha', 1 - depth * (1-progress)**3)
        self.fade = self.root.after(15, self.appear, start, depth) if progress < 1 else None

    def draw(self, page, profile=None):
        if self.motion and self.visible and self.root.winfo_viewable() and page != getattr(self, 'page', None):
            if self.fade:
                self.root.after_cancel(self.fade)
            self.appear(time.monotonic(), 0.22)
        self.page = page
        self.items = []
        self.current = self.pressed = None
        self.canvas.delete('all')
        self.transitions.clear()
        self.canvas.configure(bg=self.colors['soft'], cursor='arrow')
        self.wash()
        if page == 'home':
            self.home()
        elif page == 'remove':
            self.remove_confirmation(profile)
        else:
            self.section()
        x, y, w, h, _ = tray_geometry(*self.anchor, self.y+10)
        self.height = h
        self.total = self.px(self.y+10)
        self.canvas.configure(scrollregion=(0,0,w,self.total), yscrollincrement=1)
        self.canvas.yview_moveto(0)
        self.root.geometry(f'{w}x{h}')
        self.root.update_idletasks()
        # Explicit virtual desktop coordinates also work on left/top secondary monitors.
        gui.SetWindowPos(self.hwnd, wc.HWND_TOPMOST, x, y, w, h, wc.SWP_NOACTIVATE)
        dwm = ctypes.windll.dwmapi.DwmSetWindowAttribute
        dwm(ctypes.c_void_p(self.hwnd), 33, ctypes.byref(ctypes.c_int(2)), 4)
        dwm(ctypes.c_void_p(self.hwnd), 20, ctypes.byref(ctypes.c_int(self.colors is self.palettes[1])), 4)

    def hide(self):
        if self.fade:
            self.root.after_cancel(self.fade)
            self.fade = None
        self.visible = False
        self.root.withdraw()
        self.canvas.delete('all')
        self.transitions.clear()

    def pump(self):
        self.root.update()
        if not self.visible:
            return
        foreground = gui.GetForegroundWindow()
        if foreground == self.hwnd:
            self.foreground = foreground
        elif foreground != self.foreground:
            self.hide()
            return
        # Clicking a non-activating window (such as the taskbar) may not move focus.
        if any(win32api.GetAsyncKeyState(k) & 0x8000 for k in (wc.VK_LBUTTON, wc.VK_RBUTTON)):
            x, y = gui.GetCursorPos()
            l, t, r, b = gui.GetWindowRect(self.hwnd)
            if not (l <= x < r and t <= y < b):
                self.hide()

    def hit(self, event):
        x, y = event.x/self.scale, self.canvas.canvasy(event.y)/self.scale
        for i, (_, (l, t, r, b), *_) in enumerate(self.items):
            if l <= x <= r and t <= y <= b:
                return i
        return None

    def tint(self, item, target):
        if not self.motion:
            self.canvas.itemconfigure(item, fill=target)
            return
        start = time.monotonic()
        self.transitions[item] = start
        before, after = (bytes.fromhex(color[1:]) for color in (self.canvas.itemcget(item, 'fill'), target))

        def step():
            if not self.visible or self.transitions.get(item) != start:
                return
            progress = min(1, (time.monotonic()-start)/0.12)
            fill = bytes(round(b+(a-b)*(1-progress)**3) for a, b in zip(before, after))
            self.canvas.itemconfigure(item, fill='#'+fill.hex())
            if progress < 1:
                self.root.after(16, step)
            else:
                del self.transitions[item]
        step()

    def highlight(self, index):
        if index == self.current or not self.visible:
            return
        for i in (self.current, index):
            if i is not None:
                _, _, bg, base, hover = self.items[i]
                self.tint(bg, self.colors[hover if index == i else base])
        self.current = index
        self.canvas.configure(cursor='hand2' if index is not None else 'arrow')

    def press(self, event):
        self.pressed = self.hit(event)
        self.highlight(self.pressed)

    def release(self, event):
        index, self.pressed = self.pressed, None
        if index is not None and index == self.hit(event):
            self.activate(index)

    def back_page(self):
        if self.page == 'keys':
            return self.previous_page
        if self.page == 'widget':
            return 'close'
        if self.page == 'history':
            return 'settings'
        return 'accounts' if self.page in ('check', 'remove', 'add') else 'home'

    def activate(self, index):
        if not self.visible:
            return
        action = self.items[index][0]
        if action == 15:
            self.previous_page = self.page
            self.keys = list(self.campus.options.get('keys', DEFAULT_KEYS))
            self.busy = self.campus.busy_keys(self.keys)
            self.editing = None
            self.draw('keys')
        elif action == 18:
            self.draw('check')
        elif action == 17:
            self.draw('add')
        elif action == 13:
            self.draw('history')
        elif action in (5, 'recheck'):
            if action == 'recheck' or not self.campus.release:
                self.campus.check_release()
            self.draw('updates')
        elif action == 12 and not self.campus.sync_option().is_file():
            self.draw('enable')
        elif isinstance(action, int) and action >= 11000:
            profile = action - 11000
            if not self.campus.locked and profile in self.campus.profiles.ids and profile != self.campus.profile:
                self.draw('remove', profile)
        elif action == 'close':
            self.hide()
        elif self.page == 'widget' and isinstance(action, tuple):
            self.campus.messages.put(('tray', action))
        elif isinstance(action, tuple) and self.page == 'keys':
            self.edit_key(*action)
        elif isinstance(action, str):
            self.draw(action)
        else:
            self.hide()
            self.campus.messages.put(('tray', action))

    def scroll(self, event):
        self.canvas.yview_scroll(self.px(-event.delta / 120 * 44), 'units')
        self.highlight(self.hit(event))

    def scroll_indicator(self, first, last):
        self.canvas.delete('scroll-thumb')
        if not self.visible or self.height >= self.total:
            return
        top = self.canvas.canvasy(0)
        x = self.px(316)
        self.canvas.create_line(x, top + float(first)*self.height + self.px(4),
                                x, top + float(last)*self.height - self.px(4),
                                width=self.px(3), fill=self.colors['off'], capstyle='round', tags='scroll-thumb')

    def key(self, event):
        key = event.keysym
        if self.page == 'remove':
            if key in ('Escape', 'BackSpace'):
                self.draw('accounts')
            elif key in ('Return', 'KP_Enter', 'space'):
                self.activate(self.remove_focus)
            elif key in ('Tab', 'Left', 'Right', 'Up', 'Down', 'Home', 'End'):
                selected = 1-self.remove_focus if key == 'Tab' else int(key in ('Right', 'Down', 'End'))
                self.focus_remove(selected)
                self.ensure_visible(selected)
            return
        if self.page == 'keys' and self.editing is not None:
            if re.fullmatch('[A-Za-z]', key):
                self.edit_key(key.upper(), self.editing)
                return
            if key in ('minus', 'Delete', 'BackSpace'):
                self.edit_key('-', self.editing)
                return
            if key in ('Escape', 'Tab', 'Down', 'Up'):
                i = self.editing
                self.editing = None
                self.draw('keys')
                self.highlight(1+2*i)
                if key == 'Escape':
                    return
        if self.page == 'widget' and key in ('Left', 'BackSpace'):
            self.hide()
        elif key == 'Escape' and self.page in ('add', 'enable'):
            self.draw(self.back_page())
        elif key == 'Escape':
            self.hide()
        elif key in ('Left','BackSpace') and self.page != 'home':
            self.draw(self.back_page())
        elif key in ('Return','KP_Enter','space','Right') and self.current is not None:
            if key != 'Right' or isinstance(self.items[self.current][0], str):
                self.activate(self.current)
        elif key in ('Up','Down','Tab','Home','End'):
            if self.page in ('details','check','history','updates') and self.total > self.height and key != 'Tab':
                if key in ('Home','End'):
                    self.canvas.yview_moveto(int(key == 'End'))
                else:
                    self.canvas.yview_scroll(self.px(44 if key == 'Down' else -44), 'units')
                self.highlight(0)
                return
            step = -1 if key == 'Up' or (key == 'Tab' and event.state & 1) else 1
            i = self.current
            if key in ('Home','End') or i is None:
                i = len(self.items)-1 if key == 'End' or step < 0 else 0
            else:
                i = (i+step) % len(self.items)
            self.highlight(i)
            self.ensure_visible(i)

    def ensure_visible(self, i):
        _, top, _, bottom = self.items[i][1]
        offset = self.canvas.canvasy(0)
        target = min(self.px(top), max(offset, self.px(bottom)-self.height))
        self.canvas.yview_moveto(target/self.total)


class Timetable:
    """Non-blocking window, updated on the tray's message thread."""
    def __init__(self, campus):
        import tkinter as tk
        self.root = tk.Tk()
        self.root.withdraw()
        self.root.title('成电校园 · 桌面课表')
        native, dark, _ = tray_preferences()
        self.theme = p = TrayPanel.palettes[int(dark)]
        self.root.configure(bg=p['soft'])
        self.root.resizable(False, False)
        self.root.protocol('WM_DELETE_WINDOW', self.root.withdraw)
        self.root.bind('<Escape>', lambda _: self.root.withdraw())
        self.root.bind('<Double-Button-1>', lambda event: campus.command(1) if isinstance(event.widget, tk.Label) else None)
        self.heading = tk.Label(self.root, bg=p['soft'], fg=p['text'], cursor='fleur', font=('Microsoft YaHei UI', 12, 'bold'))
        self.heading.pack(anchor='w', padx=16, pady=12)
        self.content = tk.Frame(self.root, bg=p['soft'])
        self.content.pack(fill='x', padx=12)
        tk.Button(self.root, text='打开成电校园', bg=p['action'], fg='white', cursor='hand2',
                  activebackground=p['active'], activeforeground='white', font=('Microsoft YaHei UI', 10, 'bold'),
                  relief='flat', command=lambda: campus.command(1)).pack(padx=12, pady=12, fill='x', ipady=5)
        self.previous = None

        self.campus = campus
        options = campus.options
        self.root.attributes('-alpha', float(options.get('alpha', 1)))
        self.root.attributes('-topmost', bool(options.get('pin', False)))
        self.parts = {'上课','考试','用电','余额','班车','待办'} - set(options.get('hidden', []))
        self.menu = tk.Menu(self.root, tearoff=False)
        if not native:
            self.menu.add_command(label='显示内容', state='disabled')
        self.flags = {}
        for name in ['上课','考试','用电','余额','班车','待办']:
            flag = self.flags[name] = tk.BooleanVar(master=self.root, value=name in self.parts)
            self.menu.add_checkbutton(label=name, variable=flag, command=self.configure)
        self.menu.add_separator()
        opacity = tk.IntVar(master=self.root, value=round(options.get('alpha', 1)*100))
        self.opacity = opacity
        for percent in [65,80,90,100]:
            self.menu.add_radiobutton(label=f'不透明度 {percent}%', value=percent, variable=opacity,
                                      command=lambda p=percent:self.configure(p))
        def options_menu(event):
            if not self.campus.show_panel('widget'):
                self.menu.tk_popup(event.x_root, event.y_root)
        self.root.bind('<Button-3>', options_menu)
        self.root.bind('<Shift-F10>', options_menu)
        self.heading.bind('<Button-1>', lambda e:setattr(self,'offset',(e.x_root-self.root.winfo_x(),e.y_root-self.root.winfo_y())))
        self.heading.bind('<B1-Motion>',lambda e:self.place(e.x_root-self.offset[0], e.y_root-self.offset[1]))
        self.root.bind('<Configure>',self.moved)
        self.pending = None
        self.root.after(250,lambda:self.place(*options.get('position',[48,80])))

    def configure(self, percent=None):
        self.parts = {k for k,v in self.flags.items() if v.get()}
        opts = self.campus.options
        opts['hidden'] = list(self.flags.keys() - self.parts)
        if percent:
            opts['alpha'] = percent/100
            self.root.attributes('-alpha',opts['alpha'])
        self.previous = None
        save_options(opts)

    def place(self, x, y):
        monitor = win32api.MonitorFromPoint((x,y), 2)
        left, top, right, bottom = win32api.GetMonitorInfo(monitor)['Work']
        hwnd = gui.GetParent(self.root.winfo_id()) or self.root.winfo_id()
        a,b,c,d = gui.GetWindowRect(hwnd)
        x = max(left,min(x,right-c+a))
        y = max(top,min(y,bottom-d+b))
        if c-a <= right-left:
            x = left if x-left<18 else right-c+a if right-c+a-x<18 else x
        if d-b <= bottom-top:
            y = top if y-top<18 else bottom-d+b if bottom-d+b-y<18 else y
        if (a,b)!=(x,y):
            gui.SetWindowPos(hwnd,0,x,y,0,0,wc.SWP_NOSIZE|wc.SWP_NOZORDER|wc.SWP_NOACTIVATE)

    def moved(self,event):
        if event.widget != self.root or self.root.state() != 'normal':
            return
        if self.pending:
            self.root.after_cancel(self.pending)
        def remember():
            self.pending = None
            hwnd = gui.GetParent(self.root.winfo_id()) or self.root.winfo_id()
            x,y = gui.GetWindowRect(hwnd)[:2]
            self.place(x,y)
            if self.campus.options.get('position') != [x,y]:
                self.campus.options['position'] = [x,y]
                save_options(self.campus.options)
        self.pending = self.root.after(350,remember)

    def refresh(self, agenda, now):
        import tkinter as tk
        hwnd = gui.GetParent(self.root.winfo_id()) or self.root.winfo_id()
        screen = win32api.GetMonitorInfo(win32api.MonitorFromWindow(hwnd, 2))['Work']
        dpi = window_dpi(hwnd)
        font, wrap, pad = widget_metrics(dpi, screen[2]-screen[0], screen[3]-screen[1])
        entries = [r for r in agenda.upcoming(now) if r[2] in self.parts and not self.campus.masked]
        rows = entries[:4]
        exam = next((r for r in entries if r[2] == '考试'), None)
        if exam and exam not in rows:
            rows[-1] = exam
        current = (int(now//60000), rows, agenda.details, agenda.balance, agenda.tasks,
                   agenda.power, self.campus.masked, agenda.events, font, wrap, pad)
        if self.previous == current:
            return
        self.previous = current
        self.heading.config(font=('Microsoft YaHei UI', -font-2, 'bold'))
        self.heading.config(text=datetime.datetime.fromtimestamp(now/1000, BEIJING).strftime('%m 月 %d 日 · 近期课表'))
        for child in self.content.winfo_children():
            child.destroy()
        def row(text, tint):
            p = self.theme
            tone = {'sky':'blue', 'sun':'amber', 'mint':'green', 'lilac':'purple', 'bg':'off'}[tint]
            card = tk.Frame(self.content, bg=p[tone])
            card.pack(fill='x', pady=3)
            tk.Label(card, text=text, bg=p[tint], fg=p['text'], font=('Microsoft YaHei UI', -font),
                     width=34, wraplength=wrap, padx=pad+1, pady=pad, justify='left', anchor='w').pack(
                         fill='x', padx=(max(2, font//5), 0))
        for ts, end, kind, text in rows:
            start = datetime.datetime.fromtimestamp(ts/1000, BEIJING).strftime('%m/%d %H:%M')
            stop = datetime.datetime.fromtimestamp(end/1000, BEIJING).strftime('–%H:%M') if end > ts else ''
            mins = math.ceil((ts-now)/60000)
            left = '进行中' if mins <= 0 else f'{mins//60} 时 {mins%60} 分后' if mins >= 60 else f'{mins} 分后'
            color = 'mint' if mins <= 0 else 'sun' if kind == '考试' else 'sky'
            row(f'{kind} · {start}{stop} · {left}\n{text}', color)
        if self.campus.masked:
            row('隐私保护已开启', 'bg')
            return
        if agenda.details:
            meters = []
            if '用电' in self.parts and agenda.power:
                meters.append('余电 ' + agenda.power + ' 度')
            if '余额' in self.parts and agenda.balance:
                meters.append('余额 ¥' + agenda.balance)
            if meters:
                row('上次刷新 · ' + '    '.join(meters), 'lilac')
            if '待办' in self.parts:
                row(f'今日待办  {agenda.tasks} 项', 'mint')
            if '班车' in self.parts:
                bus = min((r for r in agenda.events if r[0]=='班车' and r[1]>now), key=lambda r:r[1],default=None)
                if bus:
                    row('班车 ' + datetime.datetime.fromtimestamp(bus[1]/1000, BEIJING).strftime('%m/%d %H:%M ') + bus[2], 'sun')
        if not agenda.details or (not rows and self.parts.intersection(['上课','考试'])):
            row('最近同步的课表中暂无待上课程或考试' if agenda.details else
                '打开控制台，在偏好中开启托盘详情。\n隐私模式下不显示课程和考试。', 'bg')



def verify_bundle():
    # Verify the frozen GUI resources as well as Node before replacing an installation.
    if not icon_path().is_file():
        raise RuntimeError('Missing Windows campus icon')
    # The interactive wizard already has a Tk root on the main thread.
    if threading.current_thread() is threading.main_thread():
        import tkinter as tk
        root = tk.Tk()
        try:
            root.withdraw()
            root.update_idletasks()
        finally:
            root.destroy()
    _, node, cli, _ = settings()
    expected = package_version(cli.parents[2])
    probe = subprocess.run([str(node), str(cli), '--version'], timeout=15, check=True,
                           encoding='utf-8', capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW)
    if probe.stdout.strip() != 'uestc-cli ' + expected:
        raise RuntimeError('version mismatch')


def install_bundle():
    import campus_setup
    source = Path(sys.executable)
    if '--run' in sys.argv or (source.name.lower() == 'campus.exe' and campus_setup.managed(source.parent)):
        campus_setup.configure_runtime(source)
        Campus().run()
        return
    per_monitor = getattr(ctypes.windll.user32, 'SetProcessDpiAwarenessContext', None)
    if per_monitor:
        per_monitor(ctypes.c_void_p(-4))
    version = package_version(settings()[2].parents[2])
    campus_setup.run_setup(source, version, icon_path(), TrayPanel.palettes[int(tray_preferences()[1])],
                           verify_bundle, lambda: release_info(version), sys.argv[1:], crest_image)


def persist_option(file, value):
    temp = file.with_suffix('.new')
    temp.write_text(value,encoding='ascii')
    os.replace(temp,file)


def record_update(status):
    try:
        entry = datetime.datetime.now(BEIJING).strftime('%Y-%m-%d %H:%M') + ' ' + status
        log = HOME / 'update-history.log'
        history = log.read_text(encoding='utf-8').splitlines() if log.exists() else []
        log.write_text('\n'.join(history[-29:] + [entry]) + '\n',encoding='utf-8')
    except OSError:
        pass


class Campus:
    def __init__(self):
        self.open = win32event.CreateEvent(None, False, False, EVENT + 'Open')
        self.exists = win32api.GetLastError() == 183
        self.reset = win32event.CreateEvent(None, False, False, EVENT + 'Restart')
        self.shutdown = win32event.CreateEvent(None, False, False, EVENT + 'Exit')
        self.proc = None
        self.link = None
        self.last_open = 0
        self.browser = None
        self.closing = False
        self.messages = queue.Queue()
        self.widget = None
        self.panel = None
        self.mode = ''
        self.options = load_options()
        self.hotkeys = {}
        self.masked = self.locked = False
        self.tag = ''
        self.icons = {}
        self.app_window = None
        self.next_icon_check = 0
        self.notification = 'inbox'
        self.pending_change = []
        self.auto_retry = False
        selected = HOME / 'active-profile.txt'
        code = selected.read_text('ascii').strip() if selected.exists() else '0'
        self.profiles = Profiles(HOME)
        self.profile = next((i for i in self.profiles.ids if str(i) == code), self.profiles.ids[0])
        if not re.fullmatch('[A-Z-]{5}', str(self.options.get('keys', DEFAULT_KEYS))):
            self.options.pop('keys', None)
        self.sync_label = ''
        self.agenda = Agenda(self.queue_path())
        self.installing = False
        self.checking = False
        self.release = None
        self.previous = None
        self.release_label = '检查更新'
        self.last_check = 0
        self.last_notice = 0

    def queue_path(self):
        return HOME / ('agenda.bin' if not self.profile else f'agenda-{self.profile}.bin')

    def sync_option(self):
        return HOME / f'background-{self.profile}.enabled'

    def campus_icon(self, size):
        if size not in self.icons:
            try:
                self.icons[size] = gui.LoadImage(0, str(icon_path()), wc.IMAGE_ICON, size, size, wc.LR_LOADFROMFILE)
            except gui.error:
                return None
        return self.icons[size]

    def show_icon(self):
        self.icon = self.campus_icon(icon_size(16, window_dpi(self.hwnd))) or gui.LoadIcon(0, wc.IDI_APPLICATION)
        gui.Shell_NotifyIcon(gui.NIM_ADD, (self.hwnd, 0, gui.NIF_ICON | gui.NIF_MESSAGE | gui.NIF_TIP,
                                         WM_ICON, self.icon, NAME))

    def launch(self):
        bash, node, cli, self.browser = settings()
        preflight(bash, node, cli)
        self.current_version = package_version(cli.parents[2])
        # Keep legacy ports, isolate future profiles from the existing demo origins.
        offset = (10 if self.mode == '--demo' else 0) if self.profile < 3 else (10010 if self.mode == '--demo' else 10)
        preferred = PORT + self.profile + offset
        self.port = free_port(preferred)
        self.tag = secrets.token_hex(4)
        self.pending_change.clear()
        if self.port != preferred:
            self.sync_label = f'端口 {preferred} 被占用，已改用 {self.port}，浏览器本地数据按端口隔离'
        build = hashlib.sha256()
        for module in sorted(cli.parents[1].rglob('*.js')):
            build.update(module.read_bytes())
        self.launched = time.monotonic()
        args = ['ui', '--no-open', '--port', str(self.port), '--reopen-on-stdin']
        args.extend(profile_args(self.profile))
        if self.mode:
            args.append(self.mode)
        if FROZEN:
            launch = [str(node),str(cli),*args]
        else:
            launch = [str(bash), '--noprofile', '--norc', '-c', 'exec "$@"',
                      'campus',node.as_posix(),cli.as_posix(),*args]
        self.proc = subprocess.Popen(launch,
            env=dict(os.environ, UESTC_CAMPUS_TRAY='1', UESTC_CAMPUS_TRAY_VERSION='2',
                     UESTC_DESKTOP_TAG=self.tag, UESTC_DESKTOP_BUILD=build.hexdigest()[:12],
                     UESTC_DESKTOP_PROFILE=str(self.profile), UESTC_DESKTOP_BUNDLE=str(int(FROZEN)),
                     UESTC_DESKTOP_INSTALLED=str(int(cli.stat().st_mtime * 1000)),
                     UESTC_DESKTOP_SYNC='1' if self.sync_option().is_file() else '0'),
            cwd=str(HOME), creationflags=subprocess.CREATE_NO_WINDOW,
            stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, bufsize=0)
        if not self.mode:
            try:
                self.proc.stdin.write(('device ' + device_key(HOME) + '\n').encode('ascii'))
            except Exception:
                self.sync_label = '无法打开 Windows 加密服务，已停用设备备份'
        threading.Thread(target=self.listen, args=(self.proc,), daemon=True).start()

    def listen(self, proc):
        pattern = rb'http://127\.0\.0\.1:' + str(self.port).encode('ascii') + rb'/\?token=[0-9a-f]{48}$'
        for data in proc.stderr:
            if proc is not self.proc:
                break
            if data.startswith(b'[campus-tray]'):
                try:
                    self.messages.put(('event', (proc, json.loads(data[len(b'[campus-tray]'):]))))
                except (ValueError, UnicodeError):
                    pass
                continue
            match = re.search(pattern, data.rstrip())
            if match:
                self.link = match.group().decode('ascii')
                gui.PostMessage(self.hwnd, WM_BOOT, 0, 0)

    def stop(self):
        proc, self.proc = self.proc, None
        self.link = None
        self.agenda = Agenda(self.queue_path())
        if proc:
            if proc.stdin:
                proc.stdin.close()
            try:
                proc.wait(8)
            except subprocess.TimeoutExpired:
                proc.terminate()
                proc.wait(4)

    def check_release(self, show=False):
        if self.checking or self.installing:
            return
        self.checking = True
        self.last_check = time.monotonic()
        self.release_label = '正在检查更新…'

        def lookup():
            try:
                info = release_info(self.current_version)
                label = '更新到 ' + info[0] if info else '已是最新正式版或更高 · 点击复查'
                self.messages.put(('release', (label, info, show)))
            except Exception:
                self.messages.put(('release', ('暂时无法检查更新 · 点击重试', None, show)))
        threading.Thread(target=lookup, daemon=True).start()

    def update(self):
        if self.checking or self.installing or self.locked:
            return
        if not self.release:
            self.check_release(True)
            return
        info = self.release
        if FROZEN:
            prompt = f'下载 v{info[0]} 并验证安装包？校验通过后将退出托盘并打开安装向导。请先保存编辑。'
            if gui.MessageBox(self.hwnd, prompt, NAME, wc.MB_YESNO | wc.MB_ICONQUESTION) != wc.IDYES:
                return
            self.installing = True

            def download():
                try:
                    path = download_setup(info)
                except Exception:
                    path = None
                self.messages.put(('setup', path))
            threading.Thread(target=download, daemon=True).start()
            return
        if gui.MessageBox(self.hwnd, '更新到 ' + info[0] + ' 并重新启动？请先保存网页内容。\n\n' + info[3],
                          NAME, wc.MB_YESNO | wc.MB_ICONQUESTION) != wc.IDYES:
            return
        self.installing = True
        self.stop()

        def work():
            try:
                self.messages.put(('start', install_release(info)))
            except Exception:
                self.messages.put(('start', None))
        threading.Thread(target=work, daemon=True).start()

    def finish_update(self, success):
        workspace, self.previous = self.previous, None
        if not success:
            self.stop()
            if workspace:
                restore_release(workspace)
            self.launch()
        else:
            self.release = None
            self.release_label = '检查更新'
        record_update('更新成功' if success else '已回退至原版本')
        self.installing = False
        if workspace:
            shutil.rmtree(workspace, ignore_errors=True)
        gui.MessageBox(self.hwnd, '更新成功' if success else '更新未完成，已恢复原版本。', NAME, wc.MB_OK)

    def signal(self, action):
        if self.proc and self.proc.poll() is None and not self.mode:
            self.proc.stdin.write(('action ' + action + '\n').encode('ascii'))

    def matches_window(self, w):
        return (self.tag and gui.GetClassName(w).startswith('Chrome_WidgetWin') and
                f'UESTC Campus Console [{self.tag}]' in gui.GetWindowText(w))

    def find_window(self):
        windows = []
        def collect(w, _):
            if gui.IsWindowVisible(w) and self.matches_window(w):
                windows.append(w)
        gui.EnumWindows(collect, None)
        return windows[0] if windows else None

    def refresh_window_icons(self):
        # Chromium may replace the taskbar icon with a stretched favicon after
        # navigation. Only touch the tagged app window opened by this launcher.
        now = time.monotonic()
        if not self.browser or not self.tag or now < self.next_icon_check:
            return
        self.next_icon_check = now + 2
        try:
            w = self.app_window
            if not w or not gui.IsWindow(w) or not self.matches_window(w):
                self.app_window = w = self.find_window() if now - self.last_open < 30 else None
            if not w:
                return
            dpi = window_dpi(w)
            for kind, logical in ((wc.ICON_SMALL, 16), (wc.ICON_BIG, 24)):
                handle = self.campus_icon(icon_size(logical, dpi))
                if handle and gui.SendMessageTimeout(w, wc.WM_GETICON, kind, 0, wc.SMTO_ABORTIFHUNG, 100)[1] != handle:
                    gui.SendMessageTimeout(w, wc.WM_SETICON, kind, handle, wc.SMTO_ABORTIFHUNG, 100)
        except (gui.error, TimeoutError):
            # The window can close or become unresponsive between messages.
            pass

    def focus(self):
        w = self.find_window()
        if not w:
            return False
        self.app_window = w
        if gui.IsIconic(w):
            gui.ShowWindow(w, wc.SW_RESTORE)
        try:
            gui.SetForegroundWindow(w)
        except gui.error:
            gui.FlashWindow(w,True)
        return True

    def busy_keys(self, keys):
        """Probe only unowned combinations; leave the current shortcuts registered."""
        hwnd = ctypes.c_void_p(self.hwnd)
        owned = {self.options.get('keys', DEFAULT_KEYS)[i-31] for i in self.hotkeys}
        busy = set()
        for key in set(keys) - owned - {'-'}:
            if ctypes.windll.user32.RegisterHotKey(hwnd, 40, 0x4003, ord(key)):
                ctypes.windll.user32.UnregisterHotKey(hwnd, 40)
            else:
                busy.add(key)
        return busy

    def apply_keys(self, keys):
        if not re.fullmatch('[A-Z-]{5}', keys) or any(key_problems(keys, self.busy_keys(keys))):
            gui.MessageBox(self.hwnd, '快捷键有重复或已被占用，请重新选择。', NAME, wc.MB_ICONWARNING)
            return
        previous = self.options.get('keys', DEFAULT_KEYS)
        self.options['keys'] = keys
        try:
            self.register_keys()
            if self.key_error:
                raise ValueError(self.key_error)
            save_options(self.options)
        except Exception:
            self.options['keys'] = previous
            self.register_keys()
            raise

    def native_keys(self):
        # High contrast, screen reader or Tk unavailable. No free-form code to memorize.
        menu = gui.CreatePopupMenu()
        letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ-'
        keys = list(self.options.get('keys', DEFAULT_KEYS))
        try:
            for i, label in enumerate(KEY_LABELS):
                sub = gui.CreatePopupMenu()
                gui.AppendMenu(menu, wc.MF_POPUP, sub, label)
                for j, key in enumerate(letters):
                    flag = wc.MF_CHECKED if keys[i] == key else 0
                    text = '停用' if key == '-' else 'Ctrl + Alt + ' + key
                    gui.AppendMenu(sub, wc.MF_STRING | flag, 100 + 30*i + j, text)
            gui.AppendMenu(menu, wc.MF_STRING, 1, '恢复默认')
            x, y = gui.GetCursorPos()
            gui.SetForegroundWindow(self.hwnd)
            selected = gui.TrackPopupMenu(menu, wc.TPM_RETURNCMD | wc.TPM_RIGHTBUTTON, x, y, 0, self.hwnd, None)
            if selected == 1:
                self.apply_keys(DEFAULT_KEYS)
            elif selected:
                i, j = divmod(selected - 100, 30)
                keys[i] = letters[j]
                self.apply_keys(''.join(keys))
        finally:
            gui.DestroyMenu(menu)

    def manage_profile(self, cmd):
        if cmd == 18:
            matches = self.profiles.matches()
            lines = [self.profiles.summary(), '根据最近登录时核验的学号和姓名比对。']
            for i in self.profiles.ids:
                if i in matches and i > matches[i]:
                    lines.append(profile_name(i) + ' 与' + profile_name(matches[i]) + '重复')
                elif i not in self.profiles.known:
                    lines.append(profile_name(i) + ' 待核验，请登录后刷新资料')
            gui.MessageBox(self.hwnd, '\n'.join(lines), '账号查重', wc.MB_OK)
        elif cmd == 17:
            if gui.MessageBox(self.hwnd, '将切换到新账号，请先保存当前编辑。打开控制台后，点「微信登录」完成添加。', '添加账号',
                              wc.MB_OKCANCEL | wc.MB_ICONINFORMATION) == wc.IDOK:
                self.command(profile_command(self.profiles.add()))
        else:
            index = cmd - 11000
            if index not in self.profiles.ids or index == self.profile:
                return
            prompt = (f'从这台电脑删除“{profile_name(index)}”？\n\n'
                      '将清除该配置的本机登录状态、设备指纹和桌面提醒，保留历史缓存、备份和问答设置。'
                      '不会注销学校账号。')
            if index == 0:
                prompt += '\n主账号与命令行共用默认登录状态，两处都会退出。'
            if gui.MessageBox(self.hwnd, prompt, '删除账号',
                              wc.MB_YESNO | wc.MB_DEFBUTTON2 | wc.MB_ICONWARNING) == wc.IDYES:
                self.profiles.remove(index, self.profile)

    def register_keys(self):
        hwnd = ctypes.c_void_p(self.hwnd)
        for code in self.hotkeys:
            ctypes.windll.user32.UnregisterHotKey(hwnd,code)
        self.hotkeys.clear()
        failed = []
        for i,(key,action) in enumerate(zip(self.options.get('keys', DEFAULT_KEYS), KEY_ACTIONS),31):
            if key == '-':
                continue
            if ctypes.windll.user32.RegisterHotKey(hwnd,i,0x4003,ord(key)):
                self.hotkeys[i] = action
            else:
                failed.append(key)
        self.key_error = '快捷键被占用 · Ctrl+Alt+' + ' / '.join(failed) if failed else ''

    def tick(self):
        self.refresh_window_icons()
        while not self.messages.empty():
            key, data = self.messages.get()
            if key == 'tray':
                try:
                    self.command(data)
                except Exception as exc:
                    gui.MessageBox(self.hwnd, '操作未完成，请检查本机配置。' + type(exc).__name__, NAME, wc.MB_ICONERROR)
                return
            elif key == 'event':
                if data[0] is self.proc:
                    payload = data[1]
                    if self.panel and self.panel.visible and self.panel.page in ('home', 'details') and (
                            payload.get('private') or payload.get('reset') or
                                                              payload.get('health') in ('expired', 'signed-out')):
                        self.panel.hide()
                    if payload.get('reset') or payload.get('health') in ('expired','signed-out'):
                        self.pending_change.clear()
                    if 'details' in payload and 'events' in payload:
                        self.masked = self.locked or payload.get('private', False)
                    try:
                        if not self.mode:
                            self.profiles.observe(self.profile, payload)
                    except Exception:
                        self.sync_label = '本机账号核验信息未保存'
                    self.agenda.receive(payload)
                    if 'entries' in payload and self.agenda.rebuild(payload) and self.agenda.enabled:
                        if payload.get('changes'):
                            self.pending_change.append(('schedule',reminder_text(payload['changes'])
                                                        if self.agenda.details and not self.masked else '教务安排有变化，请核对课表和考表'))
                    if 'synced' in payload:
                        self.sync_label = '已同步课表与考试' if payload['synced'] else '教务同步不完整，请在控制台核对'
                    if payload.get('change') in ('成绩', '通知'):
                        msg = f"{payload['count']} 条{payload['change']}更新，请打开控制台查看"
                        self.pending_change.append(('grade' if payload['change']=='成绩' else 'inbox',msg))
            elif key == 'release':
                self.checking = False
                self.release_label, self.release, show = data
                if self.panel and self.panel.visible and self.panel.page == 'updates':
                    self.panel.draw('updates')
                elif show:
                    if self.release:
                        self.update()
                    else:
                        gui.MessageBox(self.hwnd, self.release_label, NAME, wc.MB_OK)
            elif key == 'setup':
                self.installing = False
                if data and not self.locked:
                    try:
                        import campus_setup
                        campus_setup.start_program(data, '--install-dir', str(HOME))
                        record_update('安装包已校验，已打开安装向导 v' + self.release[0])
                        self.command(4)
                        return
                    except OSError:
                        pass
                if self.panel and self.panel.visible and self.panel.page == 'updates':
                    self.panel.draw('updates')
                if not self.locked:
                    gui.MessageBox(self.hwnd, '下载、校验或启动失败，当前版本未变。可重试或打开发布页。',
                                   NAME, wc.MB_ICONERROR)
            elif key == 'start':
                self.previous = data
                if data:
                    self.deadline = time.monotonic() + 35
                    try:
                        self.launch()
                    except Exception:
                        self.finish_update(False)
                else:
                    self.finish_update(False)
        if self.installing:
            if self.previous and (not self.proc or self.proc.poll() is not None or time.monotonic() > self.deadline):
                self.finish_update(False)
            return
        if self.widget:
            self.widget.refresh(self.agenda, time.time()*1000)
            self.widget.root.update()
        if not self.mode and (not self.last_check or time.monotonic() - self.last_check > 86400):
            self.check_release()
        if time.monotonic() - self.last_notice > 10:
            self.last_notice = time.monotonic()
            due = self.agenda.due(time.time() * 1000)
            start, end = self.agenda.quiet
            now = datetime.datetime.now(BEIJING).strftime('%H:%M')
            silent = start <= now < end if start <= end else now >= start or now < end
            if not due and self.pending_change and not silent:
                self.notification, msg = self.pending_change.pop(0)
                due = [msg]
            elif due:
                self.notification = 'inbox' if '消息' in due[0] else 'schedule'
            if due:
                gui.Shell_NotifyIcon(gui.NIM_MODIFY, (self.hwnd, 0, gui.NIF_INFO, WM_ICON, self.icon,
                                                     NAME, '有新提醒，请打开控制台查看' if self.masked else reminder_text(due), 10000, NAME, 1))
        for event, cmd in [(self.open, 1), (self.reset, 3), (self.shutdown, 4)]:
            if win32event.WaitForSingleObject(event, 0) == win32event.WAIT_OBJECT_0:
                self.command(cmd)
                return
        if self.proc and self.proc.poll() is None and time.monotonic()-self.launched > 60:
            self.auto_retry = False
        if self.proc and self.proc.poll() is not None:
            if not self.auto_retry:
                self.auto_retry = True
                self.stop()
                self.launch()
                return
            gui.MessageBox(self.hwnd, f'控制台服务已退出，重启未成功。请检查 Node、CLI 安装和端口 {self.port}。', NAME, wc.MB_ICONERROR)
            self.command(4)

    def command(self, cmd):
        if self.installing:
            return
        if isinstance(cmd, tuple) and cmd[0] == 'save-keys':
            self.apply_keys(cmd[1])
            return
        if isinstance(cmd, tuple) and cmd[0] == 'delete-profile':
            index = cmd[1]
            if not self.locked and index in self.profiles.ids and index != self.profile:
                self.profiles.remove(index, self.profile)
            return
        if isinstance(cmd, tuple) and cmd[0] in ('widget-part', 'widget-opacity'):
            if not self.widget or self.locked:
                return
            option = cmd[1]
            if cmd[0] == 'widget-part' and option in self.widget.flags:
                flag = self.widget.flags[option]
                flag.set(not flag.get())
                self.widget.configure()
            elif cmd[0] == 'widget-opacity' and option in (65, 80, 90, 100):
                self.widget.opacity.set(option)
                self.widget.configure(option)
            if self.panel and self.panel.visible and self.panel.page == 'widget':
                self.panel.draw('widget')
                for i, item in enumerate(self.panel.items):
                    if item[0] == cmd:
                        self.panel.highlight(i)
                        self.panel.ensure_visible(i)
            return
        if isinstance(cmd, tuple) and cmd[0] == 'release-page':
            if self.release and self.release == cmd[1] and not self.locked:
                os.startfile('https://github.com/itknow666/uestc-cli/releases/tag/v' + self.release[0])
            return
        if isinstance(cmd, tuple) and cmd[0] == 'review-update':
            if self.release and self.release == cmd[1] and not self.locked:
                self.update()
            return
        confirmed_sync = False
        if isinstance(cmd, tuple):
            if self.locked or cmd[1] != self.profile:
                return
            if cmd[0] == 'confirm-add':
                self.command(profile_command(self.profiles.add()))
                return
            if cmd[0] != 'confirm-enable' or self.sync_option().is_file():
                return
            confirmed_sync = True
            cmd = 12
        if cmd in (17, 18) or cmd >= 11000:
            self.manage_profile(cmd)
            return
        choice = next((i for i in self.profiles.ids if cmd == profile_command(i)), None)
        if cmd == 5:
            self.update()
            return
        if cmd == 1 and self.proc and self.proc.poll() is None:
            if self.focus():
                return
            if time.monotonic() - self.last_open > 1:
                self.proc.stdin.write(b'open\n')
                self.last_open = time.monotonic()
        elif choice is not None or cmd in (10,11,12):
            if choice == self.profile and not self.mode:
                self.command(1)
                return
            if cmd == 12:
                option = self.sync_option()
                if option.is_file():
                    option.unlink()
                else:
                    if not confirmed_sync and gui.MessageBox(self.hwnd, '启用后，托盘启动时自动同步课表和考表，运行中每 30 分钟检查成绩和校园通知。此设置仅对当前账号配置生效。', NAME, wc.MB_YESNO) != wc.IDYES:
                        return
                    persist_option(option, '1')
            self.stop()
            self.sync_label = ''
            if choice is not None:
                self.profile = choice
                persist_option(HOME / 'active-profile.txt', str(self.profile))
            self.mode = {10:'--offline',11:'--demo'}.get(cmd, '')
            self.agenda = Agenda(self.queue_path())
            self.launch()
        elif cmd == 15:
            self.native_keys()
        elif cmd == 16:
            self.proc.stdin.write(b'open\n')
        elif cmd == 13:
            history = HOME / 'update-history.log'
            gui.MessageBox(self.hwnd, history.read_text('utf-8') if history.exists() else '暂无本地更新记录', NAME, wc.MB_OK)
        elif cmd == 14:
            if not self.widget:
                self.command(6)
            if self.widget:
                root = self.widget.root
                root.deiconify()
                root.attributes('-topmost', not root.attributes('-topmost'))
                self.options['pin'] = bool(root.attributes('-topmost'))
                save_options(self.options)
        elif cmd == 6:
            if self.widget is None:
                self.widget = Timetable(self)
            if self.widget.root.state() == 'normal':
                self.widget.root.withdraw()
            else:
                self.widget.refresh(self.agenda, time.time()*1000)
                self.widget.root.deiconify()
                self.widget.root.lift()
        elif cmd == 2:
            toggle_startup()
        elif cmd == 3:
            self.stop()
            self.launch()
        elif cmd == 4:
            self.closing = True
            gui.DestroyWindow(self.hwnd)

    def show_panel(self, page='home'):
        if self.panel and self.panel.visible:
            self.panel.hide()
            return True
        try:
            native, dark, motion = tray_preferences()
            if native:
                return False
            cursor = gui.GetCursorPos()
            monitor = win32api.MonitorFromPoint(cursor, wc.MONITOR_DEFAULTTONEAREST)
            work = win32api.GetMonitorInfo(monitor)['Work']
            dx, dy = ctypes.c_uint(), ctypes.c_uint()
            ctypes.windll.shcore.GetDpiForMonitor(ctypes.c_void_p(int(monitor)), 0,
                                                  ctypes.byref(dx), ctypes.byref(dy))
            if self.panel is None:
                self.panel = TrayPanel(self)
            self.panel.show(cursor, work, dx.value or 96, dark, motion, page)
            return True
        except Exception:
            # Tk may be missing in a minimal Python installation.
            if self.panel:
                self.panel.root.destroy()
                self.panel = None
            return False

    def tray(self, hwnd, msg, wparam, lparam):
        if lparam == getattr(gui,'NIN_BALLOONUSERCLICK',wc.WM_USER+5):
            self.signal(self.notification)
            self.command(1)
        if lparam == wc.WM_LBUTTONDBLCLK:
            self.command(1)
        if lparam == wc.WM_RBUTTONUP:
            if self.show_panel():
                return 0
            menu = gui.CreatePopupMenu()
            try:
                if self.sync_label:
                    gui.AppendMenu(menu,wc.MF_STRING | wc.MF_GRAYED,0,self.sync_label)
                if self.mode:
                    gui.AppendMenu(menu,wc.MF_STRING | wc.MF_GRAYED,0,'演示模式' if self.mode=='--demo' else '离线模式')
                if self.key_error:
                    gui.AppendMenu(menu, wc.MF_STRING | wc.MF_GRAYED, 0, self.key_error)
                for line in ([] if self.mode or self.masked else self.agenda.labels()):
                    gui.AppendMenu(menu, wc.MF_STRING | wc.MF_GRAYED, 0, line)
                gui.AppendMenu(menu, wc.MF_SEPARATOR, 0, '')
                for key, text in enumerate(['打开成电校园', '开机自动启动', '重新启动控制台', '退出', '正在更新…' if self.installing else self.release_label, '桌面课表'], 1):
                    checked = key == 2 and startup().exists() or key == 6 and self.widget and self.widget.root.state() == 'normal'
                    flag = wc.MF_CHECKED if checked else 0
                    gui.AppendMenu(menu, wc.MF_STRING | flag, key, text)
                gui.AppendMenu(menu,wc.MF_SEPARATOR,0,'')
                matches = self.profiles.matches()
                for i in self.profiles.ids:
                    selected = i == self.profile and not self.mode
                    label = profile_name(i) + (' · 重复' if i in matches else '')
                    gui.AppendMenu(menu, wc.MF_STRING | (wc.MF_CHECKED if selected else 0), profile_command(i), label)
                gui.AppendMenu(menu, wc.MF_STRING, 17, '添加账号')
                gui.AppendMenu(menu, wc.MF_STRING, 18, '检查重复')
                if len(self.profiles.ids) > 1:
                    remove = gui.CreatePopupMenu()
                    gui.AppendMenu(menu, wc.MF_POPUP, remove, '删除账号')
                    for i in self.profiles.ids:
                        if i != self.profile:
                            gui.AppendMenu(remove, wc.MF_STRING, 11000+i, profile_name(i))
                options = ['离线查看','演示模式','启动同步与后台检查','更新与回退记录','课表和考试倒计时置顶']
                for code, title in enumerate(options,10):
                    enabled = ((code==10 and self.mode=='--offline') or (code==11 and self.mode=='--demo') or
                               (code==12 and self.sync_option().is_file()) or
                               (code==14 and self.widget and self.widget.root.attributes('-topmost')))
                    gui.AppendMenu(menu,wc.MF_STRING | (wc.MF_CHECKED if enabled else 0),code,title)
                gui.AppendMenu(menu,wc.MF_STRING,15,'自定义全局快捷键')
                gui.AppendMenu(menu,wc.MF_STRING,16,'重新授权本机窗口')
                x, y = gui.GetCursorPos()
                gui.SetForegroundWindow(hwnd)
                cmd = gui.TrackPopupMenu(menu, wc.TPM_RETURNCMD | wc.TPM_RIGHTBUTTON, x, y, 0, hwnd, None)
                if cmd:
                    self.command(cmd)
            finally:
                gui.DestroyMenu(menu)
        return 0

    def on_message(self, hwnd, msg, wparam, lparam):
        try:
            if msg == 0x02B1 and wparam == 8:
                self.locked = False
                return 0
            if msg == 0x02B1 and wparam == 7:
                self.locked = self.masked = True
                if self.panel:
                    self.panel.hide()
                self.signal('lock')
                return 0
            if msg == wc.WM_HOTKEY and wparam in self.hotkeys:
                if self.panel:
                    self.panel.hide()
                action = self.hotkeys[wparam]
                if action:
                    self.signal(action)
                if action != 'privacy':
                    self.command(1)
                else:
                    self.masked = True
                return 0
            if msg == WM_ICON:
                return self.tray(hwnd, msg, wparam, lparam)
            if msg == WM_BOOT:
                url, self.link = self.link, None
                if url and self.previous:
                    if not healthy(self.port):
                        self.finish_update(False)
                        return 0
                    self.finish_update(True)
                if url:
                    self.last_open = time.monotonic()
                    if self.browser:
                        self.app_window = None
                        self.next_icon_check = self.last_open + 0.5
                        win32api.ShellExecute(0, 'open', str(self.browser), '--app=' + url, str(HOME), wc.SW_SHOWNORMAL)
                    else:
                        os.startfile(url)
            elif msg == self.taskbar:
                self.show_icon()
            elif msg == wc.WM_DESTROY:
                self.closing = True
                gui.PostQuitMessage(0)
            else:
                return gui.DefWindowProc(hwnd, msg, wparam, lparam)
        except Exception as exc:
            gui.MessageBox(hwnd, '操作未完成，请检查本机配置。' + type(exc).__name__, NAME, wc.MB_ICONERROR)
        return 0

    def run(self):
        if self.exists:
            win32event.SetEvent(self.reset if win32api.GetAsyncKeyState(wc.VK_SHIFT) & 0x8000 else self.open)
            return
        per_monitor = getattr(ctypes.windll.user32, 'SetProcessDpiAwarenessContext', None)
        if per_monitor:
            per_monitor(ctypes.c_void_p(-4))
        self.taskbar = gui.RegisterWindowMessage('TaskbarCreated')
        cls = gui.WNDCLASS()
        cls.hInstance = win32api.GetModuleHandle(None)
        cls.lpszClassName = 'UestcCampusTray'
        cls.lpfnWndProc = self.on_message
        atom = gui.RegisterClass(cls)
        self.hwnd = gui.CreateWindow(atom, NAME, 0, 0, 0, 0, 0, 0, 0, cls.hInstance, None)
        try:
            self.show_icon()
            self.register_keys()
            ctypes.windll.wtsapi32.WTSRegisterSessionNotification(ctypes.c_void_p(self.hwnd), 0)
            self.launch()
            while not self.closing and not gui.PumpWaitingMessages():
                if self.panel and self.panel.visible:
                    self.panel.pump()
                self.tick()
                # Wake on input immediately, even when the menu was previously hidden.
                interval = 16 if self.panel and self.panel.visible else 150
                win32event.MsgWaitForMultipleObjects((), False, interval, wc.QS_ALLINPUT)
        finally:
            ctypes.windll.wtsapi32.WTSUnRegisterSessionNotification(ctypes.c_void_p(self.hwnd))
            for code in self.hotkeys:
                ctypes.windll.user32.UnregisterHotKey(ctypes.c_void_p(self.hwnd),code)
            self.stop()
            if self.panel:
                self.panel.root.destroy()
            if self.widget:
                self.widget.root.destroy()
            gui.Shell_NotifyIcon(gui.NIM_DELETE, (self.hwnd, 0))
            for handle in self.icons.values():
                gui.DestroyIcon(handle)


if __name__ == '__main__':
    try:
        if FROZEN and '--verify' in sys.argv:
            verify_bundle()
        elif FROZEN:
            install_bundle()
        else:
            Campus().run()
    except Exception as exc:
        if '--verify' in sys.argv or '--silent' in sys.argv:
            sys.exit(1)
        hint = str(exc) if isinstance(exc, RuntimeError) else '请核对桌面配置、程序文件和写入权限。'
        ctypes.windll.user32.MessageBoxW(None, '无法启动校园控制台。' + hint, NAME, 16)

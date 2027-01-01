export const webTools = String.raw`
  const topQuery = $('topQuery');
  topQuery.onclick = () => {
    if (!state.brief) return;
    open('find', topQuery.value);
    topQuery.value = '';
  };
  topQuery.oninput = () => { if (topQuery.value) topQuery.onclick(); };
  topQuery.onkeydown = (e) => {
    if (e.key === 'Enter') topQuery.onclick();
  };
  $('compactHero').onclick = () => {
    layout.foldHero = !layout.foldHero;
    saveAppearance();
  };
  function sizeWorkspace() {
    const html = document.documentElement;
    html.dataset.density = layout.density === 'compact' ? 'compact' : 'regular';
    html.classList.toggle('fold-hero', !!layout.foldHero);
    const b = $('compactHero');
    b.setAttribute('aria-expanded', String(!layout.foldHero));
    b.title = b.textContent = layout.foldHero ? '展开横幅' : '收起横幅';
  }
  const weekCard = document.querySelector('.week-card'), wrap = $('ttContainer');
  const focusWeek = $('focusWeek');
  const behindWeek = new Set();
  function expandWeek(on) {
    if (on === document.documentElement.classList.contains('week-only')) return;
    document.documentElement.classList.toggle('week-only', on);
    focusWeek.textContent = on ? '退出全屏' : '全屏课表';
    focusWeek.setAttribute('aria-pressed', String(on));
    if (on) {
      weekCard.setAttribute('aria-label', '全屏课表，按 Esc 退出');
      for (let n = weekCard; n && n !== document.body; n = n.parentElement) {
        for (const sibling of n.parentElement.children) {
          if (sibling !== n && !sibling.inert && !sibling.matches('dialog,script,template,[role=status]')) {
            sibling.inert = true;
            behindWeek.add(sibling);
          }
        }
      }
      focusWeek.focus({preventScroll:true});
    } else {
      weekCard.removeAttribute('aria-label');
      for (const el of behindWeek) el.inert = false;
      behindWeek.clear();
    }
    fitTimetable();
    centerToday();
    drawTime();
  }
  focusWeek.onclick = () => expandWeek(!document.documentElement.classList.contains('week-only'));
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !document.querySelector('dialog[open]')) expandWeek(false);
  });
  const clockLine = el('div', {id: 'periodLine', 'aria-hidden': 'true'});
  function drawTime() {
    clockLine.remove();
    if (!wrap.clientWidth || tableMode !== 'week' || !nowTime || archive || state.selectedWeek !== state.currentWeek) return;
    const mins = minute(nowTime);
    const row = PERIODS.findIndex(([, start]) => mins >= minute(start) && mins < minute(start) + 45);
    if (row < 0) return;
    const slot = wrap.querySelectorAll('tbody .tt-period')[row];
    const today = wrap.querySelector('th.today-col');
    if (!slot || !today) return;
    const base = wrap.getBoundingClientRect(), rect = slot.getBoundingClientRect();
    const fraction = (mins - minute(PERIODS[row][1])) / 45;
    clockLine.style.top = rect.top - base.top + wrap.scrollTop + fraction * rect.height + 'px';
    clockLine.style.left = today.getBoundingClientRect().left - base.left + wrap.scrollLeft + 'px';
    clockLine.style.width = today.offsetWidth + 'px';
    clockLine.dataset.time = nowTime;
    wrap.append(clockLine);
  }
  new ResizeObserver(drawTime).observe(wrap);
  const tip = box('lesson-tip');
  tip.hidden = true;
  document.body.append(tip);
  function hideTip() { tip.hidden = true; }
  function previewLesson(e) {
    const btn = e.target.closest('.tt-block');
    if (!btn?.lesson || e.pointerType === 'touch') return;
    const c = btn.lesson;
    const detail = [c.room || '教室待定', c.teacher, c.weeksText].filter(Boolean);
    tip.replaceChildren(node('strong', c.courseName), node('span', DAYS[btn.slotDay - 1] + ' · ' +
      clock(+btn.dataset.start) + '–' + clock(+btn.dataset.end)), node('span', detail.join(' · ')));
    tip.hidden = false;
    const r = btn.getBoundingClientRect();
    tip.style.left = Math.max(10, Math.min(innerWidth - tip.offsetWidth - 10, r.left + r.width/2 - tip.offsetWidth/2)) + 'px';
    tip.style.top = (r.top > tip.offsetHeight + 16 ? r.top - tip.offsetHeight - 8 : r.bottom + 8) + 'px';
  }
  wrap.addEventListener('pointerover', previewLesson);
  wrap.addEventListener('focusin', previewLesson);
  for (const name of ['pointerout', 'focusout', 'click']) wrap.addEventListener(name, hideTip);
  window.addEventListener('scroll', hideTip, true);
  window.addEventListener('resize', hideTip);

  let dismissedSchool = '';
  function autoSchoolStatus() {
    const bar = $('schoolStatus'), info = state.academic;
    const why = info?.autoSync && !info.running && !info.schoolWeb && !state.mode && info.message;
    const notice = why ? [owner,info.completedAt,why].join('|') : '';
    if (!why && !info?.running) dismissedSchool = '';
    bar.hidden = !why || notice === dismissedSchool;
    const canUseWeb = !!(info?.http202 === 'incomplete' && owner && syncPort && !info.fixed &&
      (info.selected || info.mode) !== 'webvpn');
    const display = notice + '|' + canUseWeb;
    if (bar.hidden || bar.dataset.notice === display) return;
    bar.dataset.notice = display;
    const needsCheck = info.http202 === 'verification' || (!info.http202 && why.includes('学校要求安全验证'));
    bar.replaceChildren(node('strong', needsCheck ? '教务自动同步需要验证' : '教务自动同步未完成'),
      node('span', why), node('span', '课表 ' + fmt(stamps.schedule) + ' · 考表 ' + fmt(stamps.exams)));
    if (needsCheck) {
      const vpn = (info.selected || info.mode) === 'webvpn';
      academicHelp(bar,{kind:'captcha',message:vpn ? 'WebVPN' : '直连'});
      bar.append(btn('从教务网页导入', () => openAcademicImport('schedule',vpn)));
    } else if (canUseWeb) {
      academicHelp(bar, {kind:'service', http202:'incomplete', message:why});
      bar.append(btn('用教务网页同步', () => syncPhone(true), 'primary'));
    } else if (info.http202 === 'incomplete' && owner && $('phoneLogin') && !schoolPort && !syncPort) {
      bar.append(btn('导入电脑备份', () => openAcademicImport('snapshot', (info.selected || info.mode) === 'webvpn')));
    }
    bar.append(btn('同步设置', () => open('settings',{key:'academic'})), btn('收起', () => {
      dismissedSchool = notice;
      bar.hidden = true;
    },'quiet'));
  }
  function syncFeedback(result, failure) {
    const bar = $('syncReport');
    bar.hidden = false;
    bar.replaceChildren();
    const warnings = result?.warnings || [];
    for (const [key, name, count, unit] of [
      ['schedule','课表',result?.coursesSynced,'条'], ['exams','考表',result?.examsSynced,'场']
    ]) {
      const missing = failure || !result || result.semesterId === '' ||
        warnings.some(s => s.startsWith(name + '同步失败')) || count == null;
      const status = missing ? (stamps[key] ? '保留 ' + fmt(stamps[key]) + ' 的记录' : '尚未更新')
        : '已同步 ' + count + ' ' + unit;
      const tag = node('span', name + ' · ' + status, missing ? 'sync-warn' : 'sync-ok');
      bar.append(tag);
      if (missing && !failure && !result?.http202 && !warnings.some(w => w.includes('HTTP 202'))) {
        const retry = btn('重试' + name, async () => {
          retry.disabled = true;
          try {
            await partial(key);
            tag.textContent = name + ' · 已更新 ' + fmt(stamps[key]);
            tag.className = 'sync-ok';
            retry.remove();
            if (!bar.querySelector('.sync-warn')) $('problem').hidden = true;
          } catch(e) {
            retry.disabled = false;
            notifyUI(e.message);
          }
        });
        bar.append(retry);
      }
    }
    bar.append(btn('收起', () => { bar.hidden = true; }, 'quiet'));
  }
  function markTile(tile, art) {
    const key = ({mail: 'inbox', exam: 'exams'})[art] || art;
    const busy = pendingModules.has(key), error = moduleErrors.has(key);
    const text = busy ? '更新中' : error ? '更新失败 · ' + fmt(stamps[key]) :
      stamps[key] ? fmt(stamps[key]) : '未更新';
    const tag = node('small', text, 'tile-stamp' + (error ? ' failed' : ''));
    tile.querySelector('.kpi-label').after(tag);
    tile.title += ' · ' + text;
    tile.dataset.originalTitle = tile.title;
  }
  function reviewCount(date, cell) {
    const tasks = (prefs.tasks || []).filter(t => t.exam && t.date === date);
    if (!tasks.length) return;
    const done = tasks.filter(t => t.done).length;
    const progress = el('progress',{max: tasks.length, value:done, 'aria-label': '复习进度 ' + done + '/' + tasks.length});
    cell.append(progress, node('small', '复习 ' + done + '/' + tasks.length,'review-count'));
  }
`;

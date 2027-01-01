// Called only in the HTTPS EAMS WebView, after a user has opted in.
// Same-origin, read-only business requests. Do not follow redirects or answer challenges.
async function syncSchool(label, report = () => {}, signal) {
  const base = 'https://eams.uestc.edu.cn/eams/';
  const path = location.pathname.replace(/;jsessionid=[A-Za-z0-9._~-]+$/i, '');
  const home = path === '/eams/home.action';
  const courses = path === '/eams/courseTableForStd.action';
  const examsPage = path === '/eams/stdExamTable.action';
  if (location.origin !== new URL(base).origin || !(home || courses || examsPage) || !document.body)
    throw Error('verify');
  // The standalone course selector has no menu, logout link or "我的课表" title.
  // Match its labels only at the corresponding official URL. Never treat labels as identity.
  function checkPage() {
    const text = (document.title + ' ' + document.body.innerText).replace(/\s/g, '');
    if (document.querySelector('input[type=password],form[action*="/authserver/login"],#pwdEncryptSalt') ||
        /安全验证|人机验证|请完成验证|访问验证|重复登录|统一身份认证登录/.test(text)) throw Error('verify');
    if (/退出|注销|教务|课程管理|我的课表|学籍管理/.test(text)) return true;
    if (courses) return /课表类型/.test(text) && /选择教学周|学年学期/.test(text);
    return examsPage && /考试类型|考试类别|我的考试/.test(text) &&
      (/学年学期|考试时间/.test(text) || (text.includes('考试日期') && text.includes('考试安排')));
  }
  if (!checkPage()) throw Error('format');
  function page(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script,style,noscript,template').forEach(node => node.remove());
    return doc;
  }
  async function read(path, fields) {
    const response = await fetch(base + path, {
      signal, mode: 'same-origin', credentials: 'same-origin', redirect: 'manual', cache: 'no-store',
      ...(fields ? { method: 'POST', body: new URLSearchParams(fields) } : {})
    });
    if (response.status === 403) throw Error('denied');
    if (response.status === 202) {
      // The shared Android/iOS reader is standalone. Only an explicit prompt warrants
      // asking for verification. Never return an accepted response to the table parser.
      const body = (await response.text()).trimStart().slice(0, 8192);
      let text;
      if (body.startsWith('{') || body.startsWith('[')) {
        try { text = JSON.parse(body).message; } catch { throw Error('incomplete'); }
        if (typeof text !== 'string') throw Error('incomplete');
      } else {
        text = body.replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
          .replace(/<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, ' ').replace(/<[^>]+>/g, ' ');
      }
      const prompt = text.trim().replace(/\s+/g, ' ');
      if (/^(?:安全验证|人机验证|访问验证|验证码|verification required|security check)[。.!！:]?$/i.test(prompt) ||
          /(?:请(?:先)?(?:完成|进行|通过)|^需要(?:先)?(?:完成|进行|通过)?)(?:安全|人机|访问)?验证|请(?:输入|填写)验证码/.test(prompt.replace(/\s/g, '')) ||
          /\b(?:please verify (?:that )?you are (?:a )?human|please complete (?:the )?(?:security check|captcha))\b/i.test(prompt)) throw Error('verify');
      throw Error('incomplete');
    }
    if (response.status === 401 || response.type === 'opaqueredirect') throw Error('verify');
    if (response.status !== 200) throw Error('network');
    const text = await response.text();
    if (text.length > 2 * 1024 * 1024) throw Error('format');
    // A link to SSO in a menu or a script does not mean the session expired.
    if (/pwdEncryptSalt|authserver\/login|type\s*=\s*["']?password|重复登录|安全验证|人机验证|请完成验证|访问验证/i.test(text)) {
      const doc = page(text);
      if (doc.querySelector('input[type=password],form[action*="/authserver/login"],#pwdEncryptSalt') ||
          /安全验证|人机验证|请完成验证|访问验证|重复登录/.test(doc.body.textContent)) throw Error('verify');
    }
    return text;
  }
  function rows(html) {
    // Detached document only. Never attach school markup to the dashboard or run its scripts.
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return Array.from(doc.querySelectorAll('tr'), tr =>
      Array.from(tr.cells, td => td.textContent.replace(/\s+/g, ' ').trim()));
  }
  // The EAMS home header identifies the logged-in student before the logout
  // link. Do not scan course tables, scripts, or arbitrary numbers on the page.
  function headerNumber(text) {
    const header = text.slice(0, 512);
    const end = header.search(/退出|注销/);
    if (end < 0) return null;
    const before = header.slice(0, end);
    const numbers = before.match(/[（(]\s*\d{8,16}\s*[)）]/g) || [];
    if (numbers.length > 1) throw Error('identity');
    if (numbers.length !== 1 || !/[)）]\s*本科/.test(before)) return null;
    return numbers[0].replace(/\D/g, '');
  }
  async function profileNumber() {
    const lines = rows(await read('stdDetail.action'));
    for (const line of lines) {
      const n = line.findIndex(key => /^学号[:：]?$/.test(key.replace(/\s/g, '')));
      if (n >= 0 && line[n + 1] && /^[a-zA-Z0-9_-]{3,40}$/.test(line[n + 1])) return line[n + 1];
    }
    throw Error('identity');
  }
  async function digest(number) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(number));
    return btoa(String.fromCharCode(...new Uint8Array(bytes)));
  }
  async function liveHeader() {
    return headerNumber(page(await read('home.action')).body.textContent);
  }
  // Use only a complete, unique option from the school form. A blank text box,
  // a preselected future term or an unlabelled hidden ID is not evidence.
  function formTerm(doc) {
    const candidates = new Set();
    for (const option of doc.querySelectorAll('select[name="semester.id"] option')) {
      const text = option.textContent.replace(/\s/g, '').replace(/学年第([12])学期$/, '-$1');
      if (text === label && /^\d{1,10}$/.test(option.value)) candidates.add(option.value);
    }
    if (candidates.size > 1) throw Error('term');
    return Array.from(candidates)[0];
  }
  async function semester() {
    if (!home) {
      // EAMS fills the selector asynchronously after the WebView load callback.
      let selected = formTerm(document);
      if (!selected && document.querySelector('select[name="semester.id"],input[id*="semesterBar"],input[name="semester.id"]')) {
        for (let n = 0; n < 6 && !selected; n++) {
          await new Promise(resolve => setTimeout(resolve, 200));
          if (signal && signal.aborted) throw Error('cancelled');
          if (!checkPage()) throw Error('format');
          selected = formTerm(document);
        }
      }
      // The school also publishes the term options in its course-search menu.
      // Only read the menu, never submit a search or guess an ID from the year.
      if (!selected && courses) selected = formTerm(page(await read('publicSearch.action')));
      if (selected) return selected;
    }
    const calendar = await read('dataQuery.action', {
      tagId: 'semesterBar00000000000Semester', dataType: 'semesterCalendar', value: '183', empty: 'false'
    });
    const ids = new Set();
    for (const block of calendar.match(/\{[^{}]{1,1200}\}/g) || []) {
      const year = /["']?\bschoolYear["']?\s*:\s*["'](\d{4}-\d{4})["']/.exec(block);
      const name = /["']?\bname["']?\s*:\s*["']?([12])\b/.exec(block);
      const id = /["']?\bid["']?\s*:\s*["']?(\d{1,10})\b/.exec(block);
      if (year && name && id && year[1] + '-' + name[1] === label) ids.add(id[1]);
    }
    if (ids.size !== 1) throw Error('term');
    return Array.from(ids)[0];
  }
  report(1);
  const header = home ? headerNumber(document.body.innerText) : await liveHeader();
  const student = await digest(header || await profileNumber());
  report(2);
  const semesterId = await semester();
  report(3);
  // Match the desktop client's semester selection for this private EAMS
  // session. Never read cookies, infer a term ID, or modify authentication.
  if (!/^\d{1,10}$/.test(semesterId)) throw Error('term');
  document.cookie = 'semester.id=' + semesterId + '; Path=/eams; Secure; SameSite=Lax';

  // Only look for the student timetable's own parameter. A student number,
  // semester, project, course or other generic "id" is never a substitute.
  const tablePath = 'courseTableForStd!courseTable.action';
  // Collect one snapshot at a time. A course page can contain the template
  // for several kinds of timetable, plus blank fields before initialization.
  function snapshot() {
    const bucket = () => ({ ids: new Set(), invalid: false, form: false, script: false });
    const studentOnly = bucket(), unspecified = bucket();
    let seen = false;
    function add(raw, kind, source) {
      if (kind === 'other') return;
      seen = true;
      const group = kind === 'std' ? studentOnly : unspecified;
      const parts = raw.split(',');
      for (const part of parts) {
        const value = part.trim();
        if (/^(?:|0+|-1|null|undefined)$/i.test(value)) continue;
        group[source] = true;
        // Keep identifiers as strings, including long server-assigned numbers.
        if (!/^\d{1,19}$/.test(value)) group.invalid = true;
        else group.ids.add(value.replace(/^0+(?=\d)/, ''));
      }
    }
    function result() {
      const group = studentOnly.ids.size || studentOnly.invalid ? studentOnly : unspecified;
      if (group.invalid) throw Error('entryInvalid');
      if (group.ids.size > 1) {
        if (group.form && group.script) throw Error('entryMixed');
        throw Error(group.form ? 'entryConflict' : 'entryBranches');
      }
      return { id: Array.from(group.ids)[0], seen };
    }
    return { add, result };
  }
  function kindOf(value) {
    if (!value) return '';
    return value === 'std' ? 'std' : 'other';
  }
  // Read only literal parameters. Never evaluate expressions on the school page.
  // Quoted examples and comments are tokens, not live addInput calls.
  function readScript(source, found) {
    if (!source || !/\bids\b/.test(source) || source.length > 2 * 1024 * 1024) return;
    const tokens = source.match(/\/\*[\s\S]*?\*\/|\/\/[^\n\r]*|"(?:\x5c.|[^"\x5c])*"|'(?:\x5c.|[^'\x5c])*'|\x60(?:\x5c.|[^\x60\x5c])*\x60|[\w$]+|[!=]==?|[^\s]/g) || [];
    const t = tokens.filter(v => !v.startsWith('//') && !v.startsWith('/*'));
    const literal = v => v && /^["']/.test(v) ? v.slice(1, -1) : v;
    const scalar = v => v && /^(?:["']|\d)/.test(v);
    function condition(i) {
      if (t[i] !== 'if' || t[i + 1] !== '(') return;
      let depth = 1, j = i + 2;
      for (; j < t.length && j < i + 65; j++) {
        if (t[j] === '(') depth++;
        if (t[j] === ')' && --depth === 0) break;
      }
      if (depth) return;
      const expr = t.slice(i + 2, j);
      const op = expr.findIndex(v => /^(?:===?|!==?)$/.test(v));
      if (op < 0 || expr.includes('&') || expr.includes('|')) return;
      const value = [expr[op - 1], expr[op + 1]].find(v =>
        v && /^["'](?:std|class|adminclass|teacher|room|classroom|lesson|course)["']$/i.test(v));
      if (!value || (literal(value).toLowerCase() !== 'std' && !/kind|type|setting/i.test(expr.join('')))) return;
      const isStudent = literal(value).toLowerCase() === 'std';
      const selected = expr[op][0] === '=' ? isStudent : !isStudent;
      // Excluding a teacher or class branch alone does not prove ownership.
      return { end: j, yes: selected ? (isStudent ? 'std' : '') : 'other',
        no: selected ? 'other' : (isStudent ? 'std' : '') };
    }
    function scope(parent, kind) {
      return { parent, kind, variables: new Map() };
    }
    let block = scope(null, ''), next, otherwise;
    const fields = [];
    for (let i = 0; i < t.length; i++) {
      const v = t[i];
      if (v === 'if') {
        const branch = condition(i);
        if (branch) { next = branch; i = branch.end; continue; }
      }
      if (v === 'else') { next = otherwise; otherwise = null; continue; }
      otherwise = null;
      if (v === '{' || (next && v !== 'if')) {
        block = scope(block, next ? next.yes : '');
        block.single = v !== '{';
        block.after = next && next.no !== undefined ? { yes: next.no } : null;
        next = null;
        if (v === '{') continue;
      }
      if (v === '}' || (v === ';' && block.single)) {
        if (block.parent) { otherwise = block.after; block = block.parent; }
        continue;
      }
      if ((v === 'case' && t[i+2] === ':') || (v === 'default' && t[i+1] === ':')) {
        // Each switch arm owns its bindings, including those read before break.
        const tag = v === 'case' ? literal(t[i+1]) : '';
        const label = /^(std|class|adminclass|teacher|room|classroom|lesson|course)$/i.test(tag) ? tag.toLowerCase() : '';
        block = scope(block.parent, kindOf(label));
      }
      if (/^(?:var|const|let)$/.test(v) && t[i+2] === '=' && scalar(t[i+3]) &&
          (!t[i+4] || /^(?:;|,)$/.test(t[i+4]))) {
        const name = t[i+1];
        block.variables.set(name, block.variables.has(name) ? null : literal(t[i+3]));
      }
      if (v === 'addInput' && t[i-1] === '.' && t[i-2] === 'form' && t[i+1] === '(') {
        let j = i+2;
        while (j < t.length && j < i+30 && t[j] !== ',' && t[j] !== ';') j++;
        if (t[j] !== ',' || t[j+2] !== ',') continue;
        const key = literal(t[j+1]), arg = t[j+3];
        if (t[j+4] !== ')' && t[j+4] !== ',') continue;
        if (key === 'setting.kind' && scalar(arg)) block.kind = kindOf(literal(arg));
        if (key !== 'ids') continue;
        let value = scalar(arg) ? literal(arg) : '';
        if (!scalar(arg)) {
          for (let b = block; b; b = b.parent) {
            if (b.variables.has(arg)) { value = b.variables.get(arg) || ''; break; }
          }
        }
        fields.push({block, value});
      }
      if (t[i+1] === ':' && scalar(t[i+2])) {
        if (literal(v) === 'setting.kind') block.kind = kindOf(literal(t[i+2]));
        if (literal(v) === 'ids' && (i === 0 || t[i-1] === '{' || t[i-1] === ',')) {
          fields.push({block, value:literal(t[i+2]), object:true});
        }
      }
    }
    for (const field of fields) {
      let kind = '';
      for (let b = field.block; b; b = b.parent) {
        if (b.kind === 'other') { kind = 'other'; break; }
        if (b.kind === 'std') kind = 'std';
      }
      if (!field.object || kind || source.includes(tablePath) || /^\s*\{?\s*["']ids["']\s*:/.test(source))
        found.add(field.value, kind, 'script');
    }
  }

  function readForm(doc) {
    const found = snapshot();
    for (const script of doc.querySelectorAll('script:not([src])')) readScript(script.textContent, found);
    for (const form of doc.querySelectorAll('form,iframe[src],frame[src]')) {
      const isForm = form.tagName === 'FORM';
      const action = form.getAttribute(isForm ? 'action' : 'src') || '';
      let target;
      try { target = new URL(action, base + 'courseTableForStd.action'); } catch { continue; }
      if (target.origin !== location.origin ||
          !['/eams/' + tablePath, '/eams/courseTableForStd.action'].includes(target.pathname)) continue;
      if (!isForm && target.pathname !== '/eams/' + tablePath) continue;
      const kinds = target.searchParams.getAll('setting.kind');
      for (const control of form.querySelectorAll('[name="setting.kind"]')) {
        if (control.disabled || (control.type === 'radio' || control.type === 'checkbox') && !control.checked) continue;
        if (control.value) kinds.push(control.value);
      }
      if (kinds.some(k => k !== 'std')) continue;
      const kind = kinds.length ? 'std' : '';
      for (const id of target.searchParams.getAll('ids')) found.add(id, kind, 'form');
      for (const input of form.querySelectorAll('input[type="hidden"][name="ids"],input[type="hidden"]#ids')) {
        if (!input.disabled && input.form === form) found.add(input.value, kind, 'form');
      }
    }
    if (/课表类型/.test(doc.body.textContent) && /学生课表/.test(doc.body.textContent)) {
      for (const input of doc.querySelectorAll('input[type="hidden"][name="ids"]')) {
        if (!input.form && !input.hasAttribute('form') && !input.disabled) found.add(input.value, '', 'form');
      }
    }
    return found.result();
  }
  async function liveForm() {
    // EAMS can replace a default selector after onPageFinished. Recheck only
    // the DOM and never request a table while candidates are inconsistent.
    for (let retry = 0; ; retry++) {
      if (signal && signal.aborted) throw Error('cancelled');
      if (!checkPage()) throw Error('format');
      try { return readForm(document); }
      catch (err) {
        if (retry >= 3 || !/^entry(Conflict|Mixed|Branches|Invalid)$/.test(err.message)) throw err;
        await new Promise(resolve => setTimeout(resolve, 350));
      }
    }
  }
  let choice = courses ? await liveForm() : { seen:false };
  if (!choice.id) {
    const entry = await read('courseTableForStd.action');
    let fresh;
    if (entry.includes('<')) {
      const doc = new DOMParser().parseFromString(entry, 'text/html');
      if (doc.querySelector('input[type=password],form[action*="/authserver/login"],#pwdEncryptSalt')) throw Error('verify');
      fresh = readForm(doc);
    } else {
      const found = snapshot();
      readScript(entry, found);
      fresh = found.result();
    }
    if (fresh.id || fresh.seen) choice = fresh;
    // Wait for a delayed control in the current document only. Never keep a
    // previous identifier when the page changes, or probe multiple candidates.
    for (let n = 0; courses && n < 8 && !choice.id; n++) {
      await new Promise(resolve => setTimeout(resolve, 250));
      if (signal && signal.aborted) throw Error('cancelled');
      if (!checkPage()) throw Error('format');
      const current = await liveForm();
      if (current.id || current.seen) choice = current;
    }
  }
  if (!choice.id) {
    if (choice.seen) throw Error('entryEmpty');
    if (courses && typeof window !== 'undefined' && !window.bg && document.querySelector('script[src]'))
      throw Error('entryScripts');
    throw Error('entryMissing');
  }
  const ownId = choice.id;

  report(4);
  const html = await read(tablePath, {
    ignoreHead: '1', 'setting.kind': 'std', startWeek: '', 'semester.id': semesterId, ids: ownId
  });
  // Keep only course constructors and numerical slot indices, never page scripts or hidden fields.
  const marker = /activity\s*=\s*new\s+TaskActivity\s*\(/g;
  const fragments = html.split(marker).slice(1);
  if (!fragments.length || fragments.length > 250) throw Error('format');
  const schedule = fragments.map(part => {
    const args = /^((?:"(?:[^"\x5c]|\x5c.)*"|'(?:[^'\x5c]|\x5c.)*'|[^'"()])*)\)\s*;/.exec(part);
    const slots = part.match(/index\s*=\s*\d+\s*\*\s*unitCount\s*\+\s*\d+\s*;/g);
    if (!args || args[1].length > 2048 || !slots) throw Error('format');
    return 'activity = new TaskActivity(' + args[1] + ');\n' + slots.join('\n');
  }).join('\n');

  const escape = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  function exam(html) {
    const table = rows(html);
    const index = table.findIndex(cols => ['课程名称','考试日期'].every(s => cols.some(c => c.includes(s))) &&
      cols.some(c => /考试时间|^考试安排$/.test(c)));
    if (index < 0) {
      const message = new DOMParser().parseFromString(html, 'text/html').body.textContent.trim();
      if (/^(?:暂无|没有|无)(?:考试安排|考试记录|符合条件的记录|数据|记录)[。！!]?$/.test(message)) return null;
      throw Error('format');
    }
    const header = table[index];
    const records = table.slice(index + 1).filter(cols => cols.join('').trim());
    if (!records.length || records.every(cols => /^(?:未安排考试|(?:暂无|没有|无)(?:考试安排|考试记录|考试|符合条件的记录|数据|记录))[。！!]?$/.test(cols.join('')))) return null;
    if (records.some(cols => cols.length !== header.length)) throw Error('format');
    const keep = header.map(key => /课程序号|课程代码|编号|课程名称|考试日期|考试时间|^考试安排$|考试地点|考场|教室|座位|情况|状态/.test(key));
    return '<table>' + [header, ...records].map((cols, n) => {
      const tag = n ? 'td' : 'th';
      return '<tr>' + cols.map((value,i) => '<' + tag + '>' + (keep[i] ? escape(value) : '') + '</' + tag + '>').join('') + '</tr>';
    }).join('') + '</table>';
  }
  const exams = [];
  for (let kind = 1; kind <= 4; kind++) {
    if (kind !== 1) await new Promise(resolve => setTimeout(resolve, 350));
    report(4 + kind);
    exams.push(exam(await read('stdExamTable!examTable.action?examType.id=' + kind + '&semester.id=' + semesterId)));
  }
  report(9);
  // Reconfirm the account with a fresh response. Never trust a stale header
  // twice, even if the visible page did not navigate during the requests.
  const fresh = header && await liveHeader();
  if (student !== await digest(fresh || await profileNumber())) throw Error('identity');
  return { student, label, semesterId, schedule, exams };
}

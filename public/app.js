// CMC Market Agent: chat UI. No framework; talks to /api/snapshot and /api/ask.

const $ = (id) => document.getElementById(id);
const messages = $('messages');
const form = $('composer');
const input = $('q');
const send = $('send');
const history = [];

// ---------- formatting ----------

function money(n) {
  if (n === null || n === undefined) return '—';
  const abs = Math.abs(n);
  if (abs >= 1e12) return `$${(n / 1e12).toFixed(2)}T`;
  if (abs >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (abs >= 1) return `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  return `$${n.toPrecision(4)}`;
}

function pct(n) {
  if (n === null || n === undefined) return { text: '', cls: '' };
  const sign = n > 0 ? '+' : '';
  return { text: `${sign}${n.toFixed(2)}%`, cls: n > 0 ? 'up' : n < 0 ? 'down' : '' };
}

function setDelta(el, n, suffix = '') {
  const p = pct(n);
  el.textContent = p.text ? `${p.text}${suffix}` : '';
  el.className = `delta ${p.cls}`;
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/** Tiny, safe Markdown: escapes first, then bold/italic/code, bullets, headings, paragraphs. */
function markdown(src) {
  const inline = (s) =>
    escapeHtml(s)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1<em>$2</em>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
  const out = [];
  let list = null;
  const flush = () => {
    if (list) out.push(`<ul>${list.join('')}</ul>`);
    list = null;
  };
  for (const raw of src.split(/\r?\n/)) {
    const line = raw.trim();
    const bullet = line.match(/^[-*•]\s+(.*)/);
    const heading = line.match(/^#{1,6}\s+(.*)/);
    if (bullet) {
      (list ??= []).push(`<li>${inline(bullet[1])}</li>`);
    } else if (!line) {
      flush();
    } else if (heading) {
      flush();
      out.push(`<h4>${inline(heading[1])}</h4>`);
    } else {
      flush();
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  flush();
  return out.join('');
}

// ---------- market snapshot ----------

async function loadSnapshot() {
  const live = $('live');
  try {
    const res = await fetch('/api/snapshot');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const s = await res.json();

    if (s.global) {
      $('t-mcap').textContent = money(s.global.totalMarketCap);
      setDelta($('t-mcap-d'), s.global.totalMarketCapChange24hPct, ' 24h');
      $('t-vol').textContent = money(s.global.totalVolume24h);
      setDelta($('t-vol-d'), s.global.totalVolumeChange24hPct, ' vs yesterday');
      $('t-btc').textContent = s.global.btcDominancePct != null ? `${s.global.btcDominancePct.toFixed(1)}%` : '—';
      setDelta($('t-btc-d'), s.global.btcDominanceChange24hPct, ' 24h');
    }
    if (s.fearGreed) {
      $('t-fg').textContent = String(s.fearGreed.value);
      $('t-fg-l').textContent = s.fearGreed.classification;
      $('t-fg-bar').style.left = `calc(${Math.max(0, Math.min(100, s.fearGreed.value))}% - 2px)`;
    }
    if (s.top) {
      $('top').innerHTML = `<tbody>${s.top
        .map((c) => {
          const p = pct(c.change24hPct);
          return `<tr><td><span class="sym">${escapeHtml(c.symbol)}</span> <span class="name">${escapeHtml(c.name)}</span></td>
            <td class="num">${money(c.price)}</td><td class="num ${p.cls}">${p.text}</td></tr>`;
        })
        .join('')}</tbody>`;
    }
    if (s.rwa) {
      $('rwa').innerHTML = `<tbody>${s.rwa
        .map(
          (a) => `<tr><td><span class="sym">${escapeHtml(a.symbol)}</span> <span class="name">${escapeHtml(a.assetType.replace('_', ' '))}</span></td>
            <td class="num">${money(a.tokenizedMarketCap)}</td><td class="num muted">${money(a.tokenizedVolume24h)} vol</td></tr>`,
        )
        .join('')}</tbody>`;
    }
    const failed = Object.keys(s.errors ?? {});
    live.className = `live ${failed.length ? 'err' : 'ok'}`;
    const time = new Date(s.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    $('live-text').textContent = failed.length ? `Partial data (${failed.join(', ')} unavailable)` : `Live · updated ${time}`;
  } catch {
    live.className = 'live err';
    $('live-text').textContent = 'Market data unavailable';
  }
}

// ---------- chat ----------

function addMessage(role, html) {
  $('welcome')?.remove();
  const node = $('tpl-msg').content.firstElementChild.cloneNode(true);
  node.classList.add(role);
  node.querySelector('.bubble').innerHTML = html;
  messages.append(node);
  messages.scrollTop = messages.scrollHeight;
  return node;
}

function renderSources(node, result) {
  const details = node.querySelector('.sources');
  const calls = result.sources ?? [];
  if (!calls.length && !result.steps?.length) return;
  const live = calls.filter((c) => !c.cached).length;
  details.querySelector('summary').textContent =
    `${calls.length} CoinMarketCap call${calls.length === 1 ? '' : 's'}` +
    ` · ${result.creditsUsed} credit${result.creditsUsed === 1 ? '' : 's'}` +
    (live < calls.length ? ` · ${calls.length - live} from cache` : '') +
    ` · ${result.model}`;
  details.querySelector('.steps').innerHTML = (result.steps ?? [])
    .map(
      (s) =>
        `<li><code>${escapeHtml(s.tool)}</code>(${escapeHtml(JSON.stringify(s.args ?? {}))})` +
        (s.ok ? '' : ` <span class="down">failed: ${escapeHtml(s.error ?? '')}</span>`) +
        '</li>',
    )
    .join('');
  details.querySelector('.calls').innerHTML = calls
    .map((c) => {
      const query = new URLSearchParams(c.params).toString();
      const ok = c.status >= 200 && c.status < 300;
      return `<li><span class="badge ${ok ? 'ok' : 'bad'}">${c.status}</span>GET ${escapeHtml(c.endpoint)}${
        query ? `?${escapeHtml(query)}` : ''
      } <span class="muted">${c.cached ? '(cached)' : `${c.elapsedMs} ms`}</span></li>`;
    })
    .join('');
  details.hidden = false;
}

async function ask(question) {
  addMessage('user', escapeHtml(question).replace(/\n/g, '<br>'));
  const pending = addMessage('agent', '<span class="thinking" aria-label="Thinking"><i></i><i></i><i></i></span> ');
  pending.querySelector('.bubble').append(' Fetching live CoinMarketCap data…');
  send.disabled = true;
  try {
    const res = await fetch('/api/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question, history: history.slice(-6) }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = res.status === 429 ? 'Too many questions in a minute. Wait a moment and try again.' : body.error;
      throw new Error(msg || `Request failed (HTTP ${res.status})`);
    }
    pending.querySelector('.bubble').innerHTML = markdown(body.answer);
    renderSources(pending, body);
    history.push({ role: 'user', content: question }, { role: 'assistant', content: body.answer });
  } catch (error) {
    pending.classList.add('error');
    pending.querySelector('.bubble').textContent = error.message;
  } finally {
    send.disabled = false;
    messages.scrollTop = messages.scrollHeight;
    input.focus();
  }
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const question = input.value.trim();
  if (question.length < 2 || send.disabled) return;
  input.value = '';
  input.style.height = '';
  ask(question);
});

input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    form.requestSubmit();
  }
});

input.addEventListener('input', () => {
  input.style.height = '';
  input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
});

$('chips').addEventListener('click', (e) => {
  const button = e.target.closest('button');
  if (button && !send.disabled) ask(button.textContent);
});

loadSnapshot();
setInterval(loadSnapshot, 60_000);

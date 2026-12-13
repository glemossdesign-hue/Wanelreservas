'use strict';
/* Wanel Beach · Reservas. Usa o mesmo banco (Supabase) e o mesmo servidor de pagamento do site de apresentação. */
const SUPABASE_URL = 'https://doxwtmocmhyuwybnzllq.supabase.co';
const SUPABASE_KEY = 'sb_publishable_QqSLkPqB5EROP8CP3cYjmw_apX59S9H';   // chave pública; nunca coloque aqui a chave secreta
const API_BASE = 'https://wanelbeach.glemoss-design.workers.dev';        // servidor de pagamento
const PAYMENTS_READY = false;                                            // mude para true quando o Mercado Pago estiver ativo
const PRICE_PER_HOUR = 90;
const WHATSAPP = 'https://wa.me/5515991963030';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const $ = (s) => document.querySelector(s);
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (s) => new Date(s + 'T12:00:00');
const longDate = (s) => parse(s).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
const ERR = {
  slot_unavailable: 'Esse horário acabou de ser reservado. Escolha outro.', outside_operating_hours: 'Esse horário está fora do funcionamento.',
  slot_blocked: 'Esse horário está bloqueado.', booking_in_the_past: 'Esse horário já passou.', no_pricing_rule: 'O preço ainda não foi configurado.',
  invalid_duration: 'Duração inválida.', sport_unavailable: 'Modalidade indisponível.', sport_not_offered_on_court: 'Essa quadra não atende a modalidade.',
  court_unavailable: 'Quadra indisponível.', not_authenticated: 'Entre na sua conta para reservar.', too_far_in_advance: 'Ainda não abrimos reservas para essa data.',
  cancellation_not_allowed_contact_establishment: 'Para cancelar uma reserva já paga, fale com o Wanel Beach pelo WhatsApp.'
};
const fail = (e) => { const m = String((e && e.message) || e); const k = Object.keys(ERR).find((x) => m.includes(x)); return k ? ERR[k] : 'Algo deu errado. Tente de novo em instantes.'; };
const S = { sport: '', court: '', date: '', picked: new Set(), prices: {}, sports: [], courts: [], name: '', email: '', ready: false, tab: 'up' };
let loadToken = 0, mode = 'login', toastTimer;

/* ---------- aviso ---------- */
function toast(t, s = '') {
  $('#toastT').textContent = t; $('#toastS').textContent = s; $('#toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 5000);
}

/* ---------- conta ---------- */
function setMode(m) {
  mode = m; $('#authMsg').textContent = '';
  $('#authTitle').textContent = { login: 'Entrar', signup: 'Criar conta', reset: 'Nova senha' }[m];
  $('#aSubmit').textContent = { login: 'Entrar', signup: 'Criar conta', reset: 'Salvar nova senha' }[m];
  $('#authSub').textContent = { login: 'Entre para reservar sua quadra e acompanhar seus horários.', signup: 'Crie sua conta para reservar quadras e ver suas reservas em um só lugar.', reset: 'Escolha uma nova senha para sua conta.' }[m];
  $('#aName').hidden = $('#aPhone').hidden = m !== 'signup';
  $('#aEmail').hidden = $('#aForgot').hidden = $('#authTabs').hidden = m === 'reset';
  $('#aPass').autocomplete = m === 'login' ? 'current-password' : 'new-password';
  document.querySelectorAll('#authTabs button').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
}
const showAuth = () => { $('#auth').hidden = false; $('#app').hidden = true; };
async function enter(user) {
  $('#auth').hidden = true; $('#app').hidden = false;
  const first = !S.ready; S.ready = true;
  S.email = user.email || '';
  const { data: p } = await sb.from('profiles').select('full_name').eq('id', user.id).maybeSingle();
  S.name = (p && p.full_name) || S.email.split('@')[0] || 'Cliente';
  $('#avatar').textContent = $('#dAv').textContent = (S.name[0] || 'W').toUpperCase();
  $('#dName').textContent = S.name; $('#dMail').textContent = S.email;
  if (!first) return;
  await loadCatalog(); renderDates(); selectDate(isoOf(new Date()));
  const pg = new URLSearchParams(location.search).get('pagamento');
  if (pg) {
    history.replaceState(null, '', location.pathname);
    if (pg === 'ok') toast('Pagamento recebido', 'Sua reserva será confirmada em instantes.');
    else if (pg === 'pendente') toast('Aguardando o pagamento', 'Confirmaremos assim que ele for aprovado.');
    else toast('Pagamento não concluído', 'Escolha o horário e tente de novo.');
    if (pg !== 'cancelado') openDrawer('up');
  }
}
sb.auth.onAuthStateChange((ev, session) => {
  setTimeout(() => {
    if (ev === 'PASSWORD_RECOVERY') { setMode('reset'); showAuth(); return; }
    if (session && mode !== 'reset') enter(session.user); else if (!session) { Object.assign(S, { ready: false, sport: '', court: '', date: '' }); S.picked.clear(); showAuth(); }
  }, 0);
});
$('#authTabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setMode(b.dataset.mode); });
$('#aPassBtn').addEventListener('click', () => {
  const p = $('#aPass'), b = $('#aPassBtn'), s = p.type === 'password';
  p.type = s ? 'text' : 'password'; b.textContent = s ? 'Ocultar' : 'Mostrar';
  b.setAttribute('aria-pressed', s); b.setAttribute('aria-label', s ? 'Ocultar senha' : 'Mostrar senha');
});
$('#authForm').addEventListener('submit', async (e) => {
  e.preventDefault(); $('#authMsg').textContent = '';
  const email = $('#aEmail').value.trim(), password = $('#aPass').value, say = (t) => { $('#authMsg').textContent = t; };
  if (password.length < 8 || (mode !== 'reset' && !email)) return say('Informe e-mail e uma senha de pelo menos 8 caracteres.');
  let r;
  if (mode === 'reset') {
    r = await sb.auth.updateUser({ password });
    if (!r.error) { mode = 'login'; const { data: { session } } = await sb.auth.getSession(); if (session) enter(session.user); return; }
  } else if (mode === 'signup') {
    const name = $('#aName').value.trim();
    if (name.length < 3) return say('Informe seu nome completo.');
    r = await sb.auth.signUp({ email, password, options: { data: { full_name: name, phone: $('#aPhone').value.trim() }, emailRedirectTo: location.origin + location.pathname } });
    if (!r.error && !r.data.session) return say('Conta criada! Enviamos um e-mail de confirmação: abra a mensagem e clique no link para entrar.');
  } else r = await sb.auth.signInWithPassword({ email, password });
  if (r.error) {
    const m = r.error.message || '';
    say(/already registered|already exists/i.test(m) ? 'Este e-mail já tem conta. Use a aba Entrar.'
      : /rate limit/i.test(m) ? 'Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo.'
      : /not confirmed/i.test(m) ? 'Confirme seu e-mail antes de entrar. Procure a mensagem na sua caixa de entrada.'
      : /invalid login/i.test(m) ? 'E-mail ou senha incorretos.'
      : /password/i.test(m) ? 'Senha muito fraca. Use pelo menos 8 caracteres.' : 'Não foi possível concluir. Confira os dados.');
  }
});
/* validação do e-mail ao sair do campo */
$('#aEmail').addEventListener('blur', () => {
  const v = $('#aEmail').value.trim(), bad = !!v && !/^\S+@\S+\.\S+$/.test(v);
  $('#aEmail').setAttribute('aria-invalid', bad); $('#authMsg').textContent = bad ? 'Confira o e-mail e tente de novo.' : '';
});
$('#aForgot').addEventListener('click', async () => {
  const email = $('#aEmail').value.trim();
  if (!email) { $('#authMsg').textContent = 'Digite seu e-mail acima.'; return; }
  await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  $('#authMsg').textContent = 'Se o e-mail existir, enviamos o link para criar uma nova senha.';
});

/* ---------- reserva ---------- */
async function loadCatalog() {
  const [s, c] = await Promise.all([
    sb.from('sports').select('id,name').order('name'),
    sb.from('courts').select('id,name,court_sports(sport_id)').order('name')
  ]);
  S.sports = s.data || [];
  S.courts = (c.data || []).map((x) => ({ id: x.id, name: x.name, sportIds: x.court_sports.map((y) => y.sport_id) }));
  renderSports(); renderCourts();
}
function renderSports() {
  $('#sports').innerHTML = S.sports.length ? S.sports.map((x) => `<button type="button" class="chip${x.id === S.sport ? ' on' : ''}" data-id="${esc(x.id)}">${esc(x.name)}</button>`).join('') : '<p class="hint">Modalidades em breve.</p>';
}
function renderCourts() {
  const list = S.courts.filter((c) => c.sportIds.includes(S.sport));
  $('#courts').innerHTML = !S.sport ? '<p class="hint">Escolha a modalidade primeiro.</p>'
    : list.length ? list.map((c) => `<button type="button" class="chip${c.id === S.court ? ' on' : ''}" data-id="${esc(c.id)}">${esc(c.name)}</button>`).join('') : '<p class="hint">Nenhuma quadra para essa modalidade.</p>';
}
const QUICK_DAYS = 7;    // faixa rápida: hoje + 7 dias
const MAX_DAYS = 30;     // o calendário libera os próximos 30 dias (igual ao que o site já oferecia)
function renderDates() {
  const t = new Date(), list = [];
  for (let i = 0; i <= QUICK_DAYS; i++) list.push(isoOf(new Date(t.getFullYear(), t.getMonth(), t.getDate() + i)));
  if (S.date && !list.includes(S.date)) list.push(S.date);   // data escolhida no calendário continua visível
  const h = list.map((s) => { const d = parse(s);
    return `<button type="button" class="d${s === S.date ? ' on' : ''}" data-d="${s}"><small>${d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')}</small><b>${d.getDate()}</b></button>`; }).join('');
  const x = $('#dates').scrollLeft;
  $('#dates').innerHTML = h;
  $('#dates').scrollLeft = x;   // mantém a rolagem ao escolher uma data no celular
  $('#monthLbl').textContent = S.date ? parse(S.date).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }) : '';
}
/* ---------- calendário "Ver mais datas" ---------- */
let calMonth;
function calLimits() { const m = new Date(); m.setDate(m.getDate() + MAX_DAYS - 1); return [isoOf(new Date()), isoOf(m)]; }
function renderCal() {
  const [min, max] = calLimits(), y = calMonth.getFullYear(), m = calMonth.getMonth();
  let g = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((x) => `<i aria-hidden="true">${x}</i>`).join('') + '<u></u>'.repeat(new Date(y, m, 1).getDay());
  for (let d = 1, n = new Date(y, m + 1, 0).getDate(); d <= n; d++) {
    const s = `${y}-${pad(m + 1)}-${pad(d)}`, off = s < min || s > max;
    g += `<button type="button" data-cd="${s}" class="${s === S.date ? 'on' : ''}${s === min ? ' tod' : ''}"${off ? ' disabled' : ''} aria-label="${longDate(s)}"${s === S.date ? ' aria-pressed="true"' : ''}>${d}</button>`;
  }
  $('#calGrid').innerHTML = g;
  $('#calTitle').textContent = calMonth.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
  $('#calPrev').disabled = isoOf(calMonth) <= min.slice(0, 7) + '-01';
  $('#calNext').disabled = isoOf(calMonth) >= max.slice(0, 7) + '-01';
}
function openCal() { const b = parse(S.date || isoOf(new Date())); calMonth = new Date(b.getFullYear(), b.getMonth(), 1); renderCal(); $('#calDlg').showModal(); }
$('#moreDates').addEventListener('click', openCal);
$('#calPrev').addEventListener('click', () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1); renderCal(); });
$('#calNext').addEventListener('click', () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1); renderCal(); });
$('#calClose').addEventListener('click', () => $('#calDlg').close());
$('#calDlg').addEventListener('click', (e) => { if (e.target === $('#calDlg')) $('#calDlg').close(); });
$('#calGrid').addEventListener('click', (e) => { const b = e.target.closest('[data-cd]'); if (b && !b.disabled) {
    $('#calDlg').close(); selectDate(b.dataset.cd);
    const bar = $('#dates'), el = bar.querySelector('.d.on');   // leva a faixa até a data escolhida
    if (el) bar.scrollTo({ left: el.getBoundingClientRect().left - bar.getBoundingClientRect().left + bar.scrollLeft - (bar.clientWidth - el.offsetWidth) / 2, behavior: 'smooth' });
  } });
function selectSport(id) { S.sport = id; if (!S.courts.some((c) => c.id === S.court && c.sportIds.includes(id))) S.court = ''; renderSports(); renderCourts(); loadSlots(); }
function selectCourt(id) { S.court = id; renderCourts(); loadSlots(); }
function selectDate(d) { S.date = d; renderDates(); loadSlots(); }
function togglePick(t) {
  if (S.picked.has(t)) S.picked.delete(t); else S.picked.add(t);
  document.querySelectorAll('#slots .slot').forEach((b) => b.classList.toggle('on', S.picked.has(b.dataset.t)));
  updateSum();
}
function updateSum() {
  const times = [...S.picked].sort();
  if (!times.length) { $('#sumTxt').textContent = `${brl(PRICE_PER_HOUR)} por hora. Escolha uma ou mais horas seguidas.`; return; }
  const total = times.reduce((s, t) => s + (S.prices[t] ?? PRICE_PER_HOUR), 0);
  $('#sumTxt').textContent = `${longDate(S.date)} · ${times[0]}–${pad(parseInt(times[times.length - 1], 10) + 1)}:00 · ${brl(total)}`;
}
async function loadSlots() {
  S.picked.clear(); S.prices = {}; updateSum(); $('#msg').textContent = '';
  const box = $('#slots');
  if (!S.sport || !S.court || !S.date) { box.innerHTML = '<p class="hint">Escolha a modalidade, a quadra e a data para ver os horários.</p>'; $('#openCount').textContent = ''; return; }
  const my = ++loadToken; box.innerHTML = '<p class="hint">Consultando horários…</p>';
  const { data, error } = await sb.rpc('get_court_availability', { p_date: S.date, p_sport_id: S.sport });
  if (my !== loadToken) return;
  if (error) { box.innerHTML = `<p class="hint">${esc(fail(error))}</p>`; return; }
  const slots = data.filter((x) => x.court_id === S.court);
  $('#openCount').textContent = slots.length ? `${slots.filter((x) => x.is_available).length} livres` : '';
  box.innerHTML = slots.length ? slots.map((x) => { const t = x.start_time.slice(0, 5); S.prices[t] = Number(x.price); return `<button type="button" class="slot" data-t="${t}" ${x.is_available ? '' : 'disabled'}>${t}</button>`; }).join('') : '<p class="hint">Sem horários neste dia.</p>';
}
async function startPayment(bookingId) {
  const { data: { session } } = await sb.auth.getSession();
  const r = await fetch(`${API_BASE}/api/create-checkout`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token }, body: JSON.stringify({ booking_id: bookingId }) });
  const out = await r.json().catch(() => ({}));
  if (!r.ok || !out.url) throw new Error('checkout');
  location.href = out.url;
}
async function confirmBooking() {
  const msg = $('#msg'); msg.textContent = '';
  const times = [...S.picked].sort(), hrs = times.map((t) => parseInt(t, 10));
  if (!S.sport || !S.court || !S.date || !times.length) { msg.textContent = 'Escolha modalidade, quadra, data e ao menos um horário.'; return; }
  if (hrs.some((h, i) => i && h !== hrs[i - 1] + 1)) { msg.textContent = 'Escolha horas seguidas, sem pular horários.'; return; }
  if (!PAYMENTS_READY) { msg.innerHTML = `As reservas online abrem em breve. Para reservar agora, fale no <a target="_blank" rel="noopener" href="${WHATSAPP}">WhatsApp</a>.`; return; }
  $('#confirmBtn').disabled = true; msg.textContent = 'Reservando…';
  const { data, error } = await sb.rpc('create_booking', { p_court_id: S.court, p_sport_id: S.sport, p_booking_date: S.date, p_start_time: times[0], p_duration_minutes: times.length * 60 });
  if (error) { msg.textContent = fail(error); $('#confirmBtn').disabled = false; loadSlots(); return; }
  toast('Horário reservado', 'Abrindo o pagamento seguro…');
  try { await startPayment(data.id); } catch { msg.textContent = 'Seu horário ficou guardado por alguns minutos, mas não foi possível abrir o pagamento. Abra "Minhas reservas" e toque em Pagar.'; $('#confirmBtn').disabled = false; }
}

/* ---------- painel lateral do usuário ---------- */
const STATUS = { pending_payment: 'Aguardando pagamento', confirmed: 'Confirmada', cancelled: 'Cancelada', expired: 'Expirada' };
const endOf = (b) => { const e = new Date(`${b.booking_date}T${b.end_time}`); if (b.end_time.startsWith('00:00')) e.setDate(e.getDate() + 1); return e; };
async function openDrawer(tab) {
  S.tab = tab || S.tab;
  document.querySelectorAll('#dTabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === S.tab));
  if (!$('#drawer').open) $('#drawer').showModal();
  $('#dMsg').textContent = ''; $('#dList').innerHTML = '<li class="empty">Carregando…</li>';
  const { data, error } = await sb.rpc('get_my_bookings');
  if (error) { $('#dList').innerHTML = '<li class="empty">Não foi possível carregar suas reservas.</li>'; return; }
  const now = new Date();
  const live = (b) => (b.status === 'confirmed' || (b.status === 'pending_payment' && new Date(b.hold_expires_at) > now)) && endOf(b) > now;
  const list = (S.tab === 'up' ? data.filter(live) : data.filter((b) => !live(b)))
    .sort((a, z) => (S.tab === 'up' ? 1 : -1) * (`${a.booking_date}${a.start_time}`.localeCompare(`${z.booking_date}${z.start_time}`)));
  $('#dList').innerHTML = list.length ? list.map((b) => {
    const past = S.tab === 'hist' && b.status === 'confirmed';
    const pend = b.status === 'pending_payment' && live(b);
    const st = b.status === 'pending_payment' && !pend ? 'expired' : b.status;
    const until = pend ? `<small>Pague até ${new Date(b.hold_expires_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</small>` : '';
    return `<li class="bk ${past ? 'past' : esc(st)}"><div class="t"><div><b>${esc(b.court_name)} · ${esc(b.sport_name)}</b><small>${esc(longDate(b.booking_date))} · ${esc(b.start_time.slice(0, 5))}–${esc(b.end_time.slice(0, 5))}</small>${until}</div><b>${brl(Number(b.total_price))}</b></div>
      <span class="tag">${past ? 'Concluída' : esc(STATUS[st] || st)}</span>
      ${live(b) ? `<div class="acts">${pend && PAYMENTS_READY ? `<button type="button" class="pay" data-pay="${esc(b.id)}">Pagar agora</button>` : ''}<button type="button" class="del" data-cancel="${esc(b.id)}">Cancelar</button></div>` : ''}</li>`;
  }).join('') : `<li class="empty">${S.tab === 'up' ? 'Você não tem reservas futuras.' : 'Seu histórico está vazio.'}</li>`;
}
$('#avatar').addEventListener('click', () => openDrawer('up'));
$('#dClose').addEventListener('click', () => $('#drawer').close());
$('#drawer').addEventListener('click', async (e) => {
  if (e.target === $('#drawer')) return $('#drawer').close();
  const tab = e.target.closest('#dTabs button'), pay = e.target.closest('[data-pay]'), del = e.target.closest('[data-cancel]');
  if (tab) openDrawer(tab.dataset.t);
  if (pay) { $('#dMsg').textContent = 'Abrindo o pagamento…'; try { await startPayment(pay.dataset.pay); } catch { $('#dMsg').textContent = 'Não foi possível abrir o pagamento. Tente de novo.'; } }
  if (del && confirm('Cancelar esta reserva?')) {
    const { data, error } = await sb.rpc('cancel_booking', { p_booking_id: del.dataset.cancel });
    if (error) { $('#dMsg').textContent = fail(error); return; }
    toast('Reserva cancelada', data && data.refund_review_needed ? 'O reembolso será tratado pelo Wanel Beach.' : '');
    openDrawer(); loadSlots();
  }
});
$('#logout').addEventListener('click', async () => { $('#drawer').close(); await sb.auth.signOut(); });

/* ---------- eventos da tela de reserva ---------- */
$('#sports').addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) selectSport(b.dataset.id); });
$('#courts').addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) selectCourt(b.dataset.id); });
$('#dates').addEventListener('click', (e) => { const b = e.target.closest('[data-d]'); if (b) selectDate(b.dataset.d); });
$('#slots').addEventListener('click', (e) => { const b = e.target.closest('.slot'); if (b && !b.disabled) togglePick(b.dataset.t); });
$('#confirmBtn').addEventListener('click', confirmBooking);
setMode('login'); updateSum();

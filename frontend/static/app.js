'use strict';

const $ = (id) => document.getElementById(id);
const state = { token: sessionStorage.getItem('room-booker-token') || '', role: '', rooms: [], view: 'rooms', auth: 'login', page: 1, total: 0, roomRequest: 0, bookingRequest: 0, slotRequest: 0, room: null, slot: null, slots: [], cancelID: null };
const errors = { INVALID_REQUEST: 'Проверьте введённые данные.', UNAUTHORIZED: 'Не удалось войти. Проверьте почту и пароль.', FORBIDDEN: 'Недостаточно прав для этого действия.', ROOM_NOT_FOUND: 'Переговорная не найдена.', SLOT_NOT_FOUND: 'Этот слот больше недоступен.', SLOT_ALREADY_BOOKED: 'Это время уже занято. Выберите другой слот.', BOOKING_NOT_FOUND: 'Бронирование не найдено.', SCHEDULE_EXISTS: 'Расписание для этой комнаты уже существует. Изменить его нельзя.', INTERNAL_ERROR: 'Ошибка сервиса. Попробуйте ещё раз позднее.' };
const time = (value) => new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(new Date(value));
const dateText = (value) => new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(value));
const range = (slot) => `${time(slot.start)} — ${time(slot.end)}`;
const today = new Date().toISOString().slice(0, 10);
$('date').value = today;
$('date').min = today;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function message(id, text = '') { $(id).textContent = text; $(id).hidden = !text; }
let toastTimer;
function toast(text) { clearTimeout(toastTimer); message('toast', text); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 5000); }
function empty(container, title, description) {
  const card = element('div', 'empty panel');
  card.append(element('span', 'empty-icon', '▦'), element('h3', '', title), element('p', '', description));
  container.replaceChildren(card);
}
function session() {
  try {
    const payload = state.token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const claims = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '=')));
    if (!['user', 'admin'].includes(claims.role) || claims.exp * 1000 <= Date.now()) throw new Error('expired');
    state.role = claims.role;
  } catch { state.token = ''; state.role = ''; sessionStorage.removeItem('room-booker-token'); }
  $('account-label').textContent = state.token ? (state.role === 'admin' ? 'Администратор' : 'Сотрудник') : 'Гостевой доступ';
  $('account-button').textContent = state.token ? 'Выйти' : 'Войти';
  $('admin-nav').hidden = state.role !== 'admin';
  $('guest-banner').hidden = Boolean(state.token);
  $('bookings-nav-label').textContent = state.role === 'admin' ? 'Все бронирования' : 'Мои бронирования';
  $('bookings-title').textContent = state.role === 'admin' ? 'Все встречи' : 'Предстоящие встречи';
}
function logout() {
  state.token = ''; state.rooms = []; state.page = 1;
  state.roomRequest++; state.bookingRequest++; state.slotRequest++;
  sessionStorage.removeItem('room-booker-token'); session();
  document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close());
  $('booking-list').replaceChildren(); $('schedule-room').replaceChildren(element('option', '', 'Выберите комнату'));
  message('rooms-error'); message('bookings-error'); showView('rooms'); renderRooms();
}
async function api(path, body) {
  const token = state.token;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(path, { method: body === undefined ? 'GET' : 'POST', headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body), signal: controller.signal });
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 401 && token && path !== '/login' && token === state.token) {
        logout(); openAuth(); throw new Error('Сессия истекла. Войдите ещё раз.');
      }
      const error = new Error(errors[data.error?.code] || 'Не удалось выполнить запрос. Попробуйте ещё раз.');
      error.code = data.error?.code;
      throw error;
    }
    return data;
  } catch (error) {
    if (error instanceof TypeError || error.name === 'AbortError') throw new Error('Сервис недоступен. Проверьте соединение и повторите попытку.');
    throw error;
  } finally { clearTimeout(timeout); }
}
function requireAuth() { if (!state.token) { openAuth(); return false; } return true; }
function showView(view) {
  if (view !== 'rooms' && !requireAuth()) return;
  if (view === 'admin' && state.role !== 'admin') return;
  state.view = view;
  for (const name of ['rooms', 'bookings', 'admin']) $(`${name}-view`).hidden = name !== view;
  document.querySelectorAll('[data-view]').forEach((button) => button.classList.toggle('active', button.dataset.view === view));
  const titles = { rooms: ['Переговорные', 'Пространство для встречи', 'Выберите переговорную. Найдите удобное время. Соберитесь вместе.'], bookings: [state.role === 'admin' ? 'Все бронирования' : 'Мои бронирования', 'Ваши встречи под рукой', 'Просматривайте бронирования и управляйте предстоящими встречами.'], admin: ['Управление', 'Создайте место для идей', 'Добавляйте переговорные и настраивайте рабочее расписание.'] };
  ['breadcrumb', 'page-title', 'page-description'].forEach((id, index) => { $(id).textContent = titles[view][index]; });
  if (view === 'bookings') loadBookings();
}
function renderRooms() {
  const query = $('search').value.trim().toLocaleLowerCase('ru');
  const capacity = Number($('capacity').value) || 0;
  const rooms = state.rooms.filter((room) => `${room.name} ${room.description || ''}`.toLocaleLowerCase('ru').includes(query) && (!capacity || (room.capacity || 0) >= capacity));
  $('room-count').textContent = rooms.length;
  const grid = $('room-grid'); grid.replaceChildren();
  $('rooms-empty').hidden = rooms.length > 0;
  if (!rooms.length) {
    $('rooms-empty').querySelector('h3').textContent = !state.token ? 'Здесь будут ваши переговорные' : state.rooms.length ? 'Ничего не найдено' : 'Пока нет переговорных';
    $('rooms-empty').querySelector('p').textContent = !state.token ? 'Войдите в аккаунт, чтобы посмотреть доступные комнаты.' : state.rooms.length ? 'Попробуйте изменить название или количество участников.' : state.role === 'admin' ? 'Добавьте первую комнату в разделе «Управление».' : 'Администратор ещё не добавил комнаты.';
  }
  rooms.forEach((room, index) => {
    const card = element('article', 'room-card panel');
    const art = element('div', 'room-art'); art.setAttribute('aria-hidden', 'true'); art.append(element('span', 'room-number', `ПЕРЕГОВОРНАЯ / ${String(index + 1).padStart(2, '0')}`));
    const body = element('div', 'room-body');
    body.append(element('h3', '', room.name), element('p', 'room-description', room.description || 'Пространство для совместной работы и продуктивных встреч.'));
    const meta = element('div', 'room-meta'); meta.append(element('span', '', room.capacity ? `♙ До ${room.capacity} человек` : '♙ Вместимость не указана'), element('span', '', '◷ Слоты по 30 мин'));
    const button = element('button', 'button room-action', state.role === 'admin' ? 'Посмотреть время' : 'Выбрать время'); button.append(element('span', '', '↗'));
    button.addEventListener('click', () => openSlots(room));
    body.append(meta, button); card.append(art, body); grid.append(card);
  });
}
async function loadRooms() {
  if (!state.token) { renderRooms(); return; }
  const request = ++state.roomRequest;
  message('rooms-error'); $('refresh').disabled = true; $('refresh').textContent = 'Загрузка…';
  try {
    const data = await api('/rooms/list');
    if (request !== state.roomRequest) return;
    state.rooms = data.rooms || []; renderRooms();
    const select = $('schedule-room'); const previous = select.value;
    const placeholder = element('option', '', 'Выберите комнату'); placeholder.value = ''; select.replaceChildren(placeholder);
    state.rooms.forEach((room) => { const option = element('option', '', room.name); option.value = room.id; select.append(option); });
    if (state.rooms.some((room) => room.id === previous)) select.value = previous;
  } catch (error) { if (request === state.roomRequest) message('rooms-error', error.message); }
  finally { $('refresh').disabled = false; $('refresh').textContent = '↻ Обновить'; }
}
function openAuth() { message('auth-error'); if (!$('auth-dialog').open) $('auth-dialog').showModal(); }
async function login(body, demo) {
  const form = $('auth-form'); const buttons = [...form.querySelectorAll('button')]; buttons.forEach((button) => { button.disabled = true; }); message('auth-error');
  try {
    if (!demo && state.auth === 'register') await api('/register', body);
    const data = await api(demo ? '/dummyLogin' : '/login', demo ? { role: demo } : body);
    state.token = data.token; sessionStorage.setItem('room-booker-token', state.token); session();
    if (!state.token) throw new Error('Сервис вернул некорректную сессию.');
    $('auth-dialog').close(); form.reset(); state.page = 1; showView('rooms'); await loadRooms(); toast('Добро пожаловать в рабочее пространство');
  } catch (error) { message('auth-error', error.message); }
  finally { buttons.forEach((button) => { button.disabled = false; }); }
}
async function openSlots(room) {
  if (!requireAuth()) return;
  if (!$('date').checkValidity() || !$('date').value) { $('date').reportValidity(); return; }
  state.room = room; state.slot = null; state.slotDate = $('date').value;
  $('slot-room-name').textContent = room.name;
  $('slot-date').textContent = `${dateText(state.slotDate)} · UTC · 30 минут на встречу`;
  $('conference').checked = false;
  $('booking-form').hidden = state.role === 'admin';
  $('slot-dialog').showModal(); await loadSlots();
}
async function loadSlots() {
  const request = ++state.slotRequest;
  state.slot = null; state.slots = []; $('book-submit').disabled = true;
  $('booking-summary').textContent = 'Выберите свободное время'; message('slots-error');
  $('slot-list').replaceChildren(element('p', 'hint', 'Загружаем свободное время…'));
  try {
    const data = await api(`/rooms/${encodeURIComponent(state.room.id)}/slots/list?date=${state.slotDate}`);
    if (request !== state.slotRequest || !$('slot-dialog').open) return;
    state.slots = (data.slots || []).filter((slot) => new Date(slot.start) > new Date());
    $('slot-list').replaceChildren();
    if (!state.slots.length) $('slot-list').append(element('p', 'hint', 'На эту дату нет свободных слотов. Выберите другую дату на странице переговорных.'));
    state.slots.forEach((slot) => {
      const button = element('button', 'button slot-button', range(slot)); button.type = 'button'; button.setAttribute('aria-pressed', 'false');
      if (state.role === 'admin') { button.disabled = true; button.title = 'Бронировать могут пользователи'; }
      button.addEventListener('click', () => {
        state.slot = slot;
        document.querySelectorAll('.slot-button').forEach((item) => { item.classList.remove('selected'); item.setAttribute('aria-pressed', 'false'); });
        button.classList.add('selected'); button.setAttribute('aria-pressed', 'true');
        $('booking-summary').textContent = `${state.room.name} · ${dateText(slot.start)} · ${range(slot)} UTC`;
        $('book-submit').disabled = false;
      });
      $('slot-list').append(button);
    });
    if (state.role === 'admin' && state.slots.length) $('slot-list').append(element('p', 'hint', 'Для бронирования войдите с ролью пользователя.'));
  } catch (error) { if (request === state.slotRequest) { $('slot-list').replaceChildren(); message('slots-error', error.message); } }
}
async function loadBookings() {
  if (!state.token) return;
  const request = ++state.bookingRequest;
  message('bookings-error'); $('refresh-bookings').disabled = true; $('pagination').hidden = true;
  $('booking-list').replaceChildren(element('p', 'hint', 'Загружаем встречи…'));
  try {
    const data = await api(state.role === 'admin' ? `/bookings/list?page=${state.page}&pageSize=20` : '/bookings/my');
    if (request !== state.bookingRequest) return;
    const bookings = data.bookings || []; state.total = data.pagination?.total || bookings.length;
    const list = $('booking-list'); list.replaceChildren();
    if (!bookings.length) empty(list, 'Здесь пока нет встреч', state.role === 'admin' ? 'Бронирования сотрудников появятся в этом разделе.' : 'Выберите комнату и удобное время в разделе «Переговорные».');
    bookings.forEach((booking) => {
      const card = element('article', 'booking-card panel');
      const info = element('div', 'booking-info');
      info.append(element('h3', '', booking.roomName || 'Переговорная'), element('p', '', booking.start && booking.end ? `${dateText(booking.start)} · ${range(booking)} UTC` : `Слот: ${booking.slotId}`));
      const id = element('p', '', 'Бронь: '); id.append(element('code', '', booking.id)); info.append(id);
      if (state.role === 'admin') info.append(element('p', '', `Сотрудник: ${booking.userId}`));
      if (booking.conferenceLink) {
        try {
          const url = new URL(booking.conferenceLink);
          if (url.protocol === 'https:' || url.protocol === 'http:') { const link = element('a', '', 'Открыть видеоконференцию ↗'); link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer'; info.append(link); }
        } catch { /* Ignore invalid conference URLs. */ }
      }
      info.append(element('span', `badge ${booking.status === 'cancelled' ? 'cancelled' : ''}`, booking.status === 'cancelled' ? 'Отменено' : 'Забронировано'));
      card.append(element('div', 'booking-icon', '▤'), info);
      if (state.role === 'user' && booking.status === 'active') {
        const button = element('button', 'button small', 'Отменить');
        button.addEventListener('click', () => { state.cancelID = booking.id; message('cancel-error'); $('cancel-dialog').showModal(); }); card.append(button);
      }
      list.append(card);
    });
    $('pagination').hidden = state.role !== 'admin' || state.total <= 20;
    $('page-info').textContent = `${state.page} / ${Math.max(1, Math.ceil(state.total / 20))}`;
    $('prev-page').disabled = state.page <= 1; $('next-page').disabled = state.page * 20 >= state.total;
  } catch (error) { if (request === state.bookingRequest) { $('booking-list').replaceChildren(); message('bookings-error', error.message); } }
  finally { $('refresh-bookings').disabled = false; }
}
async function submitForm(form, action, onError) {
  const button = form.querySelector('button[type="submit"]');
  if (button.disabled) return;
  button.disabled = true;
  try { await action(); } catch (error) { onError(error); } finally { button.disabled = false; }
}

document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => showView(button.dataset.view)));
$('account-button').addEventListener('click', () => state.token ? logout() : openAuth());
$('welcome-login').addEventListener('click', openAuth);
$('refresh').addEventListener('click', () => requireAuth() && loadRooms());
$('refresh-bookings').addEventListener('click', loadBookings);
['search', 'capacity'].forEach((id) => $(id).addEventListener('input', renderRooms));
document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => $(button.dataset.close).close()));
$('slot-dialog').addEventListener('close', () => { state.slotRequest++; state.slot = null; });
document.querySelectorAll('[data-auth]').forEach((button) => button.addEventListener('click', () => {
  state.auth = button.dataset.auth; message('auth-error');
  document.querySelectorAll('[data-auth]').forEach((item) => item.classList.toggle('selected', item === button));
  $('auth-title').textContent = state.auth === 'register' ? 'Создайте аккаунт' : 'Вход в пространство';
  $('auth-submit').textContent = state.auth === 'register' ? 'Создать аккаунт и войти' : 'Войти';
  $('password').autocomplete = state.auth === 'register' ? 'new-password' : 'current-password';
}));
$('auth-form').addEventListener('submit', (event) => { event.preventDefault(); const form = new FormData(event.currentTarget); login({ email: form.get('email').trim(), password: form.get('password') }); });
document.querySelectorAll('[data-demo]').forEach((button) => button.addEventListener('click', () => login(null, button.dataset.demo)));
$('booking-form').addEventListener('submit', async (event) => {
  event.preventDefault(); if (!state.slot || $('book-submit').disabled) return;
  const slot = state.slot; $('book-submit').disabled = true; message('slots-error');
  try {
    await api('/bookings/create', { slotId: slot.id, createConferenceLink: $('conference').checked });
    $('slot-dialog').close(); toast('Переговорная забронирована. Хорошей встречи!'); showView('bookings');
  } catch (error) {
    if (error.code === 'SLOT_ALREADY_BOOKED') await loadSlots();
    message('slots-error', error.message);
    $('book-submit').disabled = !state.slot;
  }
});
$('cancel-form').addEventListener('submit', (event) => {
  event.preventDefault(); message('cancel-error');
  submitForm(event.currentTarget, async () => { await api(`/bookings/${encodeURIComponent(state.cancelID)}/cancel`, {}); $('cancel-dialog').close(); toast('Бронирование отменено'); await loadBookings(); }, (error) => message('cancel-error', error.message));
});
$('room-form').addEventListener('submit', (event) => {
  event.preventDefault(); const form = event.currentTarget; const fields = new FormData(form); const status = form.querySelector('.form-message'); status.textContent = '';
  submitForm(form, async () => { await api('/rooms/create', { name: fields.get('name').trim(), description: fields.get('description').trim() || null, capacity: Number(fields.get('capacity')) }); form.reset(); status.textContent = 'Комната создана. Теперь настройте для неё расписание.'; await loadRooms(); toast('Переговорная добавлена'); }, (error) => { status.textContent = error.message; });
});
$('schedule-form').addEventListener('submit', (event) => {
  event.preventDefault(); const form = event.currentTarget; const fields = new FormData(form); const status = form.querySelector('.form-message'); status.textContent = '';
  const days = fields.getAll('day').map(Number);
  if (!days.length || fields.get('startTime') >= fields.get('endTime')) { status.textContent = 'Выберите рабочие дни и время окончания позже начала.'; return; }
  submitForm(form, async () => { await api(`/rooms/${encodeURIComponent(fields.get('roomId'))}/schedule/create`, { daysOfWeek: days, startTime: fields.get('startTime'), endTime: fields.get('endTime') }); status.textContent = 'Расписание создано. Слоты доступны для бронирования.'; toast('Расписание готово'); }, (error) => { status.textContent = error.message; });
});
$('prev-page').addEventListener('click', () => { if (state.page > 1) { state.page--; loadBookings(); } });
$('next-page').addEventListener('click', () => { if (state.page * 20 < state.total) { state.page++; loadBookings(); } });
session(); renderRooms(); if (state.token) loadRooms();

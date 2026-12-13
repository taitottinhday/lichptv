// Bảng "Thông báo": máy này đã bật chưa, máy người kia đã bật chưa, và nút gửi thử.
export function createNotifyPanel({ mount, role, getHeaders, enable, resync, onUnauthorized = () => {} }) {
  if (!mount) return { start() {}, stop() {}, refresh() {} };
  const partnerName = role === 'admin' ? 'Vy' : 'anh';
  const PartnerName = role === 'admin' ? 'Vy' : 'Anh';

  mount.innerHTML = `
    <details class="notify-box">
      <summary><span>🔔 Thông báo tin nhắn &amp; cuộc gọi</span><em data-notify-summary>đang kiểm tra…</em></summary>
      <ul class="notify-status">
        <li data-notify-me>Máy này: đang kiểm tra…</li>
        <li data-notify-partner>Máy của ${partnerName}: đang kiểm tra…</li>
      </ul>
      <div class="notify-actions">
        <button type="button" class="notify-button is-primary" data-notify="enable" hidden>Bật thông báo máy này</button>
        <button type="button" class="notify-button" data-notify="partner">📤 Gửi thử sang máy ${partnerName}</button>
        <button type="button" class="notify-button" data-notify="me">📲 Thử trên máy này</button>
      </div>
      <p class="notify-result" data-notify-result role="status" aria-live="polite"></p>
      <p class="notify-note">iPhone: chỉ nhận được khi đã <strong>thêm app vào Màn hình chính</strong> và bật thông báo ngay trong app đó. Đừng quên tắt Chế độ tập trung khi thử.</p>
    </details>`;

  const element = (selector) => mount.querySelector(selector);
  const details = element('details');
  const resultElement = element('[data-notify-result]');
  let running = false;
  let generation = 0;

  async function deviceState() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
    if (Notification.permission === 'denied') return 'denied';
    if (Notification.permission !== 'granted') return 'off';
    const registration = await navigator.serviceWorker.getRegistration('/');
    const subscription = await registration?.pushManager.getSubscription();
    return subscription ? 'on' : 'off';
  }

  async function serverState() {
    const response = await fetch('/api/push/status', { headers: getHeaders(), cache: 'no-store' });
    if (response.status === 401) { onUnauthorized(); throw new Error('Phiên đăng nhập đã hết hạn.'); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Máy chủ chưa phản hồi.');
    return data;
  }

  async function refresh() {
    const current = generation;
    const [device, server] = await Promise.all([deviceState().catch(() => 'off'), serverState().catch(() => null)]);
    if (current !== generation) return;
    const mine = element('[data-notify-me]');
    const theirs = element('[data-notify-partner]');
    mine.textContent = {
      on: '✅ Máy này: đã bật',
      off: '⚠️ Máy này: chưa bật',
      denied: '⛔ Máy này: đang chặn. Vào Cài đặt › Thông báo, bật cho app này.',
      unsupported: '⚠️ Máy này: trình duyệt chưa hỗ trợ. Trên iPhone hãy thêm app vào Màn hình chính rồi mở từ đó.'
    }[device];
    mine.dataset.state = device;
    const partnerState = !server ? 'unknown' : !server.configured ? 'server' : server.partner > 0 ? 'on' : 'off';
    theirs.textContent = {
      on: `✅ Máy của ${partnerName}: đã bật`,
      off: `⚠️ Máy của ${partnerName}: chưa bật. ${PartnerName} cần mở app và bấm “Bật thông báo”.`,
      server: '⚠️ Máy chủ chưa cấu hình thông báo (VAPID).',
      unknown: `❔ Máy của ${partnerName}: chưa kiểm tra được.`
    }[partnerState];
    theirs.dataset.state = partnerState;
    element('[data-notify="enable"]').hidden = device !== 'off';
    const ok = device === 'on' && partnerState === 'on';
    element('[data-notify-summary]').textContent = ok ? 'hai máy đều đã bật ✅' : 'cần bật thêm ⚠️';
    details.classList.toggle('is-warning', !ok);
  }

  async function test(target) {
    resultElement.textContent = 'Đang gửi…';
    const response = await fetch('/api/push/test', {
      method: 'POST',
      headers: getHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ target })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Chưa gửi được.');
    const where = target === 'me' ? 'máy này' : `máy của ${partnerName}`;
    resultElement.textContent = data.delivered
      ? `Đã gửi tới ${where}. Thông báo sẽ hiện trong vài giây.`
      : `Chưa có thiết bị nào của ${target === 'me' ? 'bạn' : partnerName} đăng ký nhận thông báo.`;
    await refresh();
  }

  element('.notify-actions').addEventListener('click', async (event) => {
    const action = event.target.closest('[data-notify]')?.dataset.notify;
    if (!action) return;
    try {
      if (action === 'enable') {
        await enable();
        await refresh();
      } else {
        await test(action);
      }
    } catch (error) {
      resultElement.textContent = error.message;
    }
  });

  return {
    start() {
      running = true;
      generation += 1;
      resultElement.textContent = '';
      // Đăng ký lại âm thầm: thiết bị hay bị mất đăng ký (cài lại, đổi khóa, đổi tài khoản) mà nút vẫn báo "Đã bật".
      Promise.resolve(resync()).catch((error) => console.warn('Chưa đăng ký lại được thông báo:', error.message)).finally(() => {
        if (running) refresh();
      });
    },
    stop() {
      running = false;
      generation += 1;
    },
    refresh: () => (running ? refresh() : undefined)
  };
}

/**
 * Trang mở ra khi bấm vào thông báo Bark. Bark mở đường dẫn bằng Safari, nơi Vy chưa đăng nhập
 * (app trên màn hình chính có bộ nhớ riêng), nên trang chỉ dùng token ký sẵn cho đúng mốc, đúng ngày.
 * Mở trang không làm gì cả: phải bấm nút mới ghi nhận, để trình duyệt tải trước cũng không chấm nhầm.
 */
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));

/**
 * @param {object} options
 * @param {'ready'|'test'|'expired'} options.mode
 * @param {string} [options.label]    tên mốc, ví dụ "Chấm công vào ca"
 * @param {string} [options.time]     giờ của mốc
 * @param {string} [options.emoji]
 * @param {string} [options.token]
 * @param {number} [options.snoozeMinutes]
 */
export function attendanceTapPage({ mode, label = 'Chấm công', time = '', emoji = '⏰', token = '', snoozeMinutes = 5 }) {
  const heading = mode === 'test' ? 'Chuông thử đây nè 💗' : mode === 'expired' ? 'Liên kết này hết hạn rồi' : `${label}${time ? ` · ${time}` : ''}`;
  const note = {
    test: 'Chuông Bark chạy ngon rồi. Đến giờ thật, bấm vào thông báo sẽ ra nút <b>Đã chấm công</b> để tắt chuông.',
    expired: 'Mở app Lịch của Vy để xem và bấm chấm công nha.',
    ready: 'Chấm công xong thì bấm nút dưới đây, chuông sẽ thôi reo.'
  }[mode];
  const buttons = mode === 'ready' ? `
      <button type="button" class="primary" data-action="done">✅ Đã chấm công · Tắt chuông</button>
      <button type="button" class="ghost" data-action="snooze">⏰ Báo lại sau ${snoozeMinutes} phút</button>` : '';
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="robots" content="noindex">
  <meta name="theme-color" content="#e64980">
  <title>${escapeHtml(heading)}</title>
  <link rel="icon" href="/app-icon.jpg?v=2">
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      color: #fff; text-align: center; background: radial-gradient(circle at 50% 20%, #ff8fb8, #e64980 55%, #7a1f45); }
    main { width: min(380px, 100%); }
    .emoji { display: grid; place-items: center; width: 108px; height: 108px; margin: 0 auto 18px; border-radius: 50%; background: rgba(255,255,255,.22); font-size: 56px; }
    h1 { margin: 0 0 10px; font-size: 26px; line-height: 1.25; }
    p { margin: 0 0 22px; font-size: 16px; line-height: 1.55; opacity: .95; }
    button, a.open { display: block; width: 100%; margin: 0 0 12px; padding: 17px 18px; border: 0; border-radius: 999px; font: inherit; font-size: 17px; font-weight: 800; text-decoration: none; cursor: pointer; }
    .primary { background: #fff; color: #c2255c; box-shadow: 0 10px 30px rgba(0,0,0,.18); }
    .ghost, a.open { background: rgba(255,255,255,.2); color: #fff; }
    button:disabled { opacity: .6; }
    .result { min-height: 24px; font-weight: 700; }
  </style>
</head>
<body>
  <main>
    <div class="emoji" aria-hidden="true">${escapeHtml(mode === 'expired' ? '⌛' : emoji)}</div>
    <h1>${escapeHtml(heading)}</h1>
    <p>${note}</p>${buttons}
    <a class="open" href="/">📅 Mở app Lịch của Vy</a>
    <p class="result" role="status" aria-live="polite"></p>
  </main>
  ${mode === 'ready' ? `<script>
    const token = ${JSON.stringify(token).replace(/</g, '\\u003c')};
    const result = document.querySelector('.result');
    document.querySelectorAll('[data-action]').forEach((button) => button.addEventListener('click', async () => {
      const action = button.dataset.action;
      document.querySelectorAll('[data-action]').forEach((item) => { item.disabled = true; });
      result.textContent = 'Đang ghi nhận...';
      try {
        const response = await fetch('/api/attendance/ack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, action }) });
        if (response.ok) {
          result.textContent = action === 'done' ? 'Đã ghi nhận chấm công 💗 Chuông thôi reo rồi nha.' : 'Ok, ${snoozeMinutes} phút nữa chuông reo lại nha ⏰';
          document.querySelectorAll('[data-action]').forEach((item) => item.remove());
          return;
        }
        if (response.status === 409) { result.textContent = 'Mốc này đã xong từ trước rồi nha ✅'; document.querySelectorAll('[data-action]').forEach((item) => item.remove()); return; }
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Chưa ghi nhận được.');
      } catch (error) {
        result.textContent = (error.message || 'Chưa ghi nhận được.') + ' Thử lại hoặc mở app nha.';
        document.querySelectorAll('[data-action]').forEach((item) => { item.disabled = false; });
      }
    }));
  </script>` : ''}
</body>
</html>`;
}

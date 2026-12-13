// Trạng thái đổ chuông của phòng gọi riêng (chỉ hai người, một cuộc gọi một lúc).
// Giữ trong bộ nhớ là đủ: cuộc gọi chỉ đổ chuông vài chục giây.
import { randomUUID } from 'node:crypto';

// Dài hơn giờ chờ 45 giây ở máy người gọi: máy chủ chỉ tự chốt "gọi nhỡ" khi máy gọi mất hút.
export const CALL_RING_TIMEOUT_MS = 55_000;
// App đang mở hỏi máy chủ vài giây một lần; người gọi im lâu hơn mức này là app đã bị tắt.
export const CALLER_SILENT_MS = 12_000;

export function createCallState({ ringTimeoutMs = CALL_RING_TIMEOUT_MS, keepMs = 3 * 60_000, now = () => Date.now(), onEvent = () => {} } = {}) {
  let session = null;
  let timer = null;

  const clearTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };

  function finish(status, event) {
    clearTimer();
    session.status = status;
    session.updatedAt = now();
    const call = { ...session };
    onEvent(event, call);
    return call;
  }

  // Hết giờ đổ chuông thì tính là gọi nhỡ (kể cả khi không máy nào gửi gì về nữa).
  function expire() {
    if (session?.status === 'ringing' && now() - session.createdAt >= ringTimeoutMs) finish('missed', 'missed');
  }

  return {
    start(callerRole, callType) {
      expire();
      if (session?.status === 'ringing' && session.callerRole !== callerRole) {
        // Hai người cùng bấm gọi nhau: coi như nhận máy luôn.
        if (now() - session.callerSeenAt < CALLER_SILENT_MS) {
          clearTimer();
          session.status = 'answered';
          session.updatedAt = now();
          return { call: { ...session }, answered: true };
        }
        // Người gọi trước đã tắt app: chốt là gọi nhỡ, rồi đổ chuông máy đó như cuộc gọi mới.
        finish('missed', 'missed');
      }
      clearTimer();
      session = { id: randomUUID(), callerRole, callType, status: 'ringing', createdAt: now(), updatedAt: now(), callerSeenAt: now() };
      timer = setTimeout(expire, ringTimeoutMs);
      timer.unref?.();
      return { call: { ...session }, answered: false };
    },
    answer(role) {
      expire();
      if (session?.status !== 'ringing' || session.callerRole === role) return null;
      clearTimer();
      session.status = 'answered';
      session.updatedAt = now();
      return { ...session };
    },
    // outcome: cancelled/missed (người gọi), declined/busy (người nghe).
    end(role, { outcome, callId } = {}) {
      expire();
      if (!session || (callId && callId !== session.id)) return null;
      if (role === session.callerRole) {
        // Người gọi chỉ báo về đây khi chưa hề thấy bên kia vào phòng, kể cả khi bên kia vừa bấm nhận.
        return session.status === 'ringing' || session.status === 'answered' ? finish('missed', 'missed') : null;
      }
      if (session.status !== 'ringing') return null;
      return finish('declined', outcome === 'busy' ? 'busy' : 'declined');
    },
    // viewerRole: ai đang hỏi. Người gọi còn hỏi tức là còn trên màn đổ chuông.
    snapshot(viewerRole) {
      expire();
      if (session && session.callerRole === viewerRole) session.callerSeenAt = now();
      if (!session || now() - session.updatedAt > keepMs) return null;
      return {
        id: session.id,
        callerRole: session.callerRole,
        callType: session.callType,
        status: session.status,
        ageSeconds: Math.round((now() - session.createdAt) / 1000)
      };
    }
  };
}

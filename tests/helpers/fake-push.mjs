// Nạp trước server trong test (--import): mọi thông báo gửi tới push.test.local được giữ lại và
// chuyển về tiến trình test qua IPC thay vì ra mạng. Đường dẫn chứa "gone" trả 410 như thiết bị đã gỡ app.
import https from 'node:https';
import { EventEmitter } from 'node:events';

const realRequest = https.request;

https.request = function patchedRequest(options, callback) {
  if (options?.hostname !== 'push.test.local') return realRequest.apply(this, arguments);
  const request = new EventEmitter();
  const chunks = [];
  request.write = (chunk) => { chunks.push(Buffer.from(chunk)); return true; };
  request.destroy = (error) => { if (error) request.emit('error', error); };
  request.end = () => {
    const statusCode = options.path.includes('gone') ? 410 : 201;
    process.send?.({ type: 'push', path: options.path, headers: options.headers, body: Buffer.concat(chunks).toString('base64') });
    const response = new EventEmitter();
    response.statusCode = statusCode;
    response.headers = {};
    setImmediate(() => {
      callback(response);
      response.emit('end');
    });
  };
  return request;
};

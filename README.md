# Lịch của Vy

Bản dùng thử PWA cho lịch làm việc của Phan Thị Thảo Vy.

## Cấu hình đăng nhập

Ứng dụng không còn có tài khoản mặc định. Hãy sao chép `.env.example` thành `.env`, rồi đặt `VY_USERNAME`, `VY_PASSWORD`, `ADMIN_USERNAME`, `ADMIN_PASSWORD` và `ADMIN_SESSION_SECRET`. Mỗi mật khẩu cần ít nhất 12 ký tự; secret cần ít nhất 32 byte. Tạo secret ngẫu nhiên bằng lệnh ghi trong `.env.example`. Không commit hoặc chia sẻ `.env`.

Trên Railway, thêm các biến này trong **service → Variables**. Production cũng bắt buộc có `DATABASE_URL`; ứng dụng sẽ dừng với thông báo nêu tên biến còn thiếu thay vì khởi động bằng tài khoản mặc định hoặc kho lưu trữ tạm.

## Chạy trên máy tính

```bash
npm run build
npm start
```

Mở `http://localhost:4173`.

Trong lúc phát triển giao diện, có thể dùng `npm run dev`.

Khi deploy Railway, Railway tự cấp biến `PORT`; `server.mjs` đã cấu hình để lắng nghe đúng cổng đó và host `0.0.0.0`.

## Dùng trên điện thoại

Điện thoại và máy tính cần cùng mạng Wi-Fi. Mở địa chỉ IP của máy tính với cổng `4173` trên điện thoại, sau đó chọn “Thêm vào màn hình chính”.

Trong app, bấm **Tải lịch vào điện thoại** để tải file `lich-cua-vy-nhac-06h-12h-20h.ics`. Mở file bằng ứng dụng Lịch và xác nhận thêm lịch. File này tạo 3 lời nhắn mỗi ngày lúc **06:00**, **12:00** và **20:00**, kể cả khi app đã đóng.

## Thông báo trực tiếp từ app

App có thể gửi Web Push trực tiếp cho iPhone lúc **06:00**, **12:00** và **20:00** theo giờ Việt Nam. Trên Railway, tạo thêm một dịch vụ **PostgreSQL** trong cùng project và liên kết biến `DATABASE_URL` cho service `lichptv`.

Sau khi bấm **Bật nhắc**, app sẽ gửi ngay một thông báo chào mừng để xác nhận iPhone đã đăng ký thành công. Lịch tự động chạy ở ba mốc **06:00**, **12:00** và **20:00**. Các câu nhắn được Gemini tạo mới khi đã cấu hình `GEMINI_API_KEY`; nếu chưa có key hoặc Gemini lỗi, app tự dùng câu dự phòng.

Để bật Gemini, trong Railway → service `lichptv` → **Variables**, thêm:

- `GEMINI_API_KEY`: API key lấy từ Google AI Studio.
- `GEMINI_MODEL`: để trống để dùng `gemini-2.5-flash`, hoặc nhập model khác được tài khoản hỗ trợ.

## Nhắc điểm danh (07:30 vào ca · 16:30 ra ca)

App có chuông nhắc chấm công kiểu báo thức: **07:30** nhắc chấm công vào ca, **16:30** nhắc check out ra ca (giờ Việt Nam, cố định). Chuông chỉ tắt khi bấm **Đã chấm công** trên điện thoại; nếu chưa bấm, cứ **2 phút** server gửi lại một lần, cho tới giờ của mốc kế tiếp (vào ca dừng khi đến giờ ra ca) hoặc hết ngày, rồi đánh dấu *Đã bỏ lỡ*. Nút **Báo lại sau 5 phút** tạm hoãn chuông. Mốc nào mới bật hoặc mới đổi giờ mà đã qua giờ hơn 45 phút thì không reo muộn.

- **Server là nguồn sự thật.** Trạng thái từng (người dùng, ngày, buổi) nằm ở server (bảng `attendance_settings` và `attendance_events`, tự tạo khi có `DATABASE_URL`; không có thì lưu tạm trong bộ nhớ). Tắt app, đổi máy, khởi động lại server đều không làm mất hoặc nhắc trùng. Bấm *Đã chấm công* ở một thiết bị thì mọi thiết bị khác ngừng kêu.
- **Ba lớp nhắc.** (1) Web Push về điện thoại kể cả khi app đóng, rung và kèm nút *Đã chấm công* / *Báo lại* ngay trên thông báo (Android/Chrome; iPhone bỏ qua nút nhưng vẫn mở app đúng chỗ). (2) Khi mở app: màn hình chuông toàn màn hình, nhạc tạo bằng WebAudio (3 kiểu: báo thức cổ điển, chuông nhẹ, giai điệu), âm lượng tăng dần, rung lặp, giữ màn hình sáng. (3) Nút **Tải báo thức dự phòng** xuất file `.ics` lặp Thứ 2–Thứ 7 với 6 chuông liên tiếp mỗi sáng/chiều để Lịch của máy tự kêu kể cả khi push không tới.
- **Theo ca làm việc.** Nhắc vào ca áp dụng cho ca HC, D, eAD; nhắc ra ca cho HC, eAD. Ngày nghỉ và ca đêm (18, 9, N) được bỏ qua khi bật *Bỏ qua ngày nghỉ và ca đêm* (mặc định bật). Chưa có lịch cho ngày đó thì vẫn nhắc. Có thể bật/tắt riêng từng buổi. Tài khoản Vy mặc định bật, góc của anh mặc định tắt.
- **Cần có để chạy thật:** `DATABASE_URL`, cặp khóa VAPID cho Web Push (như phần thông báo ở trên), quyền thông báo trên điện thoại, và với iPhone phải **Thêm vào Màn hình chính** (iOS 16.4 trở lên).
- **Giới hạn của nền tảng:** web/PWA không thể phát chuông tùy chỉnh hay rung liên tục khi app đang đóng; iPhone chỉ phát âm thông báo mặc định mỗi 2 phút. Chế độ Tập trung / Không làm phiền sẽ làm thông báo im lặng. Muốn chuông đúng nghĩa báo thức khi đóng app thì dùng thêm file `.ics` dự phòng hoặc bản app Capacitor có LocalNotifications (chưa dựng sẵn thư mục ios/android trong repo).
- Mã nguồn: `attendance-core.js` (luật thuần, dùng chung server và app), `attendance-service.js` (server), `attendance-ui.js` (thẻ cài đặt, màn hình chuông), `public/sw.js` (thông báo và nút bấm). Kiểm thử: `node --test` (các file `attendance-*.test.js`).

## Lời karaoke chạy theo nhạc

Màn hình nghe nhạc: trình phát (tên bài, thanh tua, nút phát, bài trước/sau) nằm trên, lời chạy bên dưới. Dòng đang hát sáng lên và tự cuộn theo nhạc; bấm vào một dòng để nghe từ dòng đó. Nút ⋯ chứa các tùy chọn (cỡ chữ, lưu offline, sửa lời, canh giờ, toàn màn hình). Trình nghe luôn phát bản gốc; muốn hát thì bấm **🎤 Karaoke** để sang phòng karaoke. Lời tĩnh nằm ở `public/lyrics/<songId>.txt`; mốc thời gian nằm riêng ở `public/lyrics-sync/<songId>.json`.

Mốc thời gian **không lấy từ LRC trên web**, vì LRC thường canh theo một bản thu khác (đã đo lệch tới gần 9 giây dù độ dài bài gần giống). Mốc được canh trực tiếp trên **đúng file audio mà bản deploy phát (trên R2)**:

1. Tách giọng hát khỏi nhạc bằng demucs (`htdemucs`).
2. Ép từng ký tự của lời vào giọng hát bằng mô hình CTC (`nguyenvulebinh/wav2vec2-base-vi-vlsp2020` cho tiếng Việt, `MMS_FA` của torchaudio cho tiếng Anh). Mỗi dòng có mốc và điểm tin cậy.
3. Đối chiếu với một nguồn độc lập (faster-whisper nghe giọng đã tách). Bài chỉ được đánh dấu `verified` khi hai nguồn ủng hộ nhau; lời sai bài sẽ bị loại. Dòng không chắc được đánh dấu `estimated`.

App tự kiểm tra trước khi chạy theo nhạc: dữ liệu phải ở trạng thái `verified`, độ dài audio đang phát lệch dữ liệu không quá `max(3 giây, 1%)`, và ít nhất 80% dòng lời đang hiển thị khớp với dòng đã canh. Không đạt thì hiện lời tĩnh thay vì chạy lệch.

Cần: ffmpeg, Node, Python 3.11, nên có GPU NVIDIA (GTX 1650 4 GB: khoảng 30 giây/bài).

```bash
# Môi trường riêng cho PyTorch bản CUDA (Linux/macOS dùng .venv-align/bin/ thay cho Scripts/)
python -m venv --system-site-packages .venv-align
.venv-align/Scripts/pip install torch==2.8.0 torchaudio==2.8.0 --index-url https://download.pytorch.org/whl/cu126
.venv-align/Scripts/pip install -r requirements.txt

# 1. Tải đúng audio bản deploy đang phát (R2) vào .align-audio/
node --env-file=.env scripts/fetch-alignment-audio.mjs .align-audio [songId ...]
# 2. Tách giọng và canh lời (kết quả nằm ở .align-vocals/, .align-ctc/, .align-cache/; chạy lại chỉ làm phần thiếu)
.venv-align/Scripts/python scripts/vocal_align.py [--songs songId ...] [--candidates <thư-mục-lời-chưa-có-trong-app>]
# 3. Chấm và ghi vào app (bỏ --apply để chỉ xem thống kê)
python scripts/publish_sync.py --apply
# 4. Đóng gói lại
npm run build
```

Khi thay file audio của một bài trên R2: xóa `.align-audio/<songId>.mp3`, `.align-vocals/<songId>.flac`, `.instrumentals/<songId>.mp3`, `.align-ctc/<songId>.json`, `.align-cache/<songId>.json` rồi chạy lại 4 bước cho bài đó.

Lưu ý: mp3 trong thư mục project (kể cả `reports/karaoke-local-audio-overrides.json`) có thể khác bản đã đưa lên R2. Khi chạy app trên máy, bài nào dùng file override khác độ dài với bản R2 sẽ hiện lời tĩnh; bản deploy vẫn chạy theo nhạc.

### Phòng karaoke

Màn hình riêng, mở bằng nút **Vào phòng karaoke** (hoặc **🎤 Karaoke** trong trình nghe). Mặc định phát **nhạc beat** (đã tách bỏ giọng ca sĩ bằng demucs) với lời chạy kiểu quán karaoke: hai dòng xen kẽ, chữ tô dần theo từng từ, đếm ngược trước khi vào câu, thẻ nhạc dạo, chấm điểm vui bằng mic, tự chuyển bài. Bài trong *danh sách mình sẽ hát* được xếp lên đầu. Phòng chỉ liệt kê bài **có cả beat lẫn lời chạy đã đạt** (`verified`).

- Nút **＋** trong danh sách xếp bài vào hàng chờ "hát sau"; hết bài (hoặc bấm ⏭) thì hát theo hàng chờ trước.
- Nút **🎚 Chỉnh giọng** mở bảng điều khiển như đầu karaoke:
  - **Tông** −6 đến +6 nửa cung (không đổi nhịp) và **Nhịp** 80–120% (không đổi tông). Nhớ riêng từng bài trên máy.
  - **Ca sĩ**: *Tắt* (beat) · *Hát dẫn* (beat cộng giọng ca sĩ nhỏ) · *Bản gốc* (nghe mẫu). Đổi giữa chừng vẫn giữ chỗ đang hát.
  - **Chữ** chỉnh sớm/trễ từng 0,1 giây (tối đa 2 giây), nhớ theo máy, để bù loa hoặc tai nghe Bluetooth làm tiếng tới trễ.
  - **Vang mic**: giọng qua mic có nhại và vang, nghe ngay trong tai. Chỉ dùng tai nghe có dây (loa ngoài sẽ hú, Bluetooth trễ).
- Đổi tông dùng `signalsmith-stretch` (MIT), chỉ tải khi bấm lần đầu; nhạc trễ thêm khoảng 0,12 giây và chữ tự bù.
- Beat sinh ra cùng lúc canh lời: `.instrumentals/<songId>.mp3` (128 kbps, cùng độ dài với bản gốc nên lời khớp). Chạy trên máy thì server phát thẳng file này.
- Đưa beat lên R2 cho bản deploy (chỉ bài bản gốc đã có trên R2; không ghi đè; ghi `public/instrumental-manifest.json`):

```bash
node scripts/upload-audio-to-r2.mjs --instrumentals           # chạy thử
node scripts/upload-audio-to-r2.mjs --instrumentals --upload  # tải lên rồi commit manifest
```

- Bản giọng dẫn là file trộn sẵn `.guides/<songId>.mp3` (beat giữ nguyên độ to, giọng ca sĩ còn 35%), tạo từ `.audio-cbr/` và `.instrumentals/` (cần ffmpeg), đưa lên R2 và ghi `public/guide-manifest.json`:

```bash
node scripts/build-guide-tracks.mjs
node scripts/upload-audio-to-r2.mjs --guides --upload
```

Đổi beat hoặc bản gốc của một bài thì xóa `.guides/<songId>.mp3` rồi chạy lại hai lệnh trên. Script tải lên không ghi đè object đã có, nên phải xóa object `guide/<songId>.mp3` trên R2 trước.

- Chất lượng tách giọng tùy bản phối: thỉnh thoảng còn nghe loáng thoáng giọng bè hoặc tiếng vang. Phòng karaoke cần mạng (beat không lưu offline).
- Mã nguồn: `karaoke-room.js` (màn hình), `karaoke-stage.js` (câu nào hiện ở đâu, đếm ngược, tô chữ), `karaoke-judge.js` (chấm điểm), `karaoke-sound.js` (tông, nhịp, mic và vang); server: `/api/karaoke/tracks` và `?variant=karaoke|guide` của `/api/audio/*`.

`scripts/align_lyrics.py` là cách canh cũ (chỉ dùng Whisper), giữ lại để tham khảo. `scripts/check_sync_vs_lrclib.py` đối chiếu độ lệch với LRCLIB (chỉ để kiểm tra, không lưu gì). Kiểm thử: `node --test` và `python -m unittest discover -s tests -p "test_*.py"`.

### Thêm bài mới từ danh sách `missing_songs.csv`

Quy trình đã dùng để đưa các bài tải bù (`download_missing.py`) vào app. Mọi bước đều chạy lại được và không ghi đè dữ liệu đang có:

```bash
# 1. Xem kế hoạch rồi ghi: bài trùng tên giữ nguyên bản đang dùng; bài mới được thêm vào
#    karaoke-new-songs.js, chép mp3 vào thư mục dự án và thêm mục vào public/audio-manifest.json
python scripts/add_new_songs.py --csv ../missing_songs.csv
python scripts/add_new_songs.py --csv ../missing_songs.csv --apply
# 2. Đưa audio lên R2 (không có --upload thì chỉ chạy thử; không ghi đè, kiểm tra md5/ETag sau khi tải lên)
node scripts/upload-audio-to-r2.mjs
node scripts/upload-audio-to-r2.mjs --upload
# 3. Lời: lấy từ LRCLIB cho bài khớp tên + nghệ sĩ + thời lượng (không ghi đè lời đã có)
python scripts/fetch_lrclib_lyrics.py --apply
# 4. Canh lời theo đúng audio trên R2 (xem phần trên), đưa beat lên R2 (xem Phòng karaoke), rồi npm run build
```

Lưu ý: lời lấy từ LRCLIB có thể không đúng với bản thu đang phát (ví dụ audio là bản tiếng Anh nhưng lời tiếng Việt). Bài như vậy sẽ không đạt `verified` ở bước canh lời và app giữ lời tĩnh. Bài không có lời trên LRCLIB thì chưa có lời; thêm tay vào `public/lyrics/<songId>.txt` rồi canh lại nếu cần. Audio thay thế tải từ YouTube không phải lúc nào cũng là đúng bản thu gốc của Zing (độ dài có thể lệch), nên hãy nghe thử trước khi phát hành.

## Góc chọn món và tài khoản nhận request

Sau khi Vy đăng nhập, phần **Hôm nay em muốn anh mua gì?** có các nhóm nước uống, món ăn, bánh và ăn vặt. Vy có thể chọn món trong danh sách hoặc ghi chú món chưa có rồi bấm gửi. Request được lưu vào PostgreSQL và gửi Web Push riêng cho tài khoản của anh.

Đăng nhập góc nhận request dùng tài khoản quản trị riêng, đặt qua các biến:

- `ADMIN_USERNAME`
- `ADMIN_PASSWORD`
- `ADMIN_SESSION_SECRET`

Sau khi vào góc nhận request, anh bấm **Bật thông báo nhận request** một lần. Khi Vy gửi món, thông báo sẽ hiện trên màn hình khóa của anh; trong góc này anh cũng có thể đánh dấu **Đang chờ mua**, **Anh mua rồi** hoặc **Đã gửi Vy**.

Trong từng request, anh có thể bấm **Mua bây giờ**, **Mua sau**, **Tối đi làm về mua** hoặc ghi một lời nhắn riêng rồi bấm **Gửi phản hồi cho Vy**. Vy sẽ nhận phản hồi bằng thông báo push trên điện thoại.

## Nhắn tin riêng Anh – Vy

App đã có luồng chat riêng cho hai người:

- Vy nhắn ở phần **Nhắn cho anh yêu** sau khi đăng nhập tài khoản Vy.
- Anh nhắn ở phần **Nhắn cho Vy** trong góc admin.
- Khi đã cấu hình Supabase, tin nhắn được lưu trong bảng `chat_messages` của Supabase và tự tải lại mỗi 4 giây.
- Tin nhắn được chia theo mốc ngày kiểu Messenger/Zalo: **Hôm nay**, **Hôm qua** hoặc ngày đầy đủ.
- Khi người kia đã bật Web Push, tin nhắn mới sẽ gửi thông báo ra màn hình khóa.
- Gửi được chữ, emoji, ảnh (kể cả ảnh chụp bằng máy ảnh filter) và lịch sử cuộc gọi.

Trong Supabase → **SQL Editor**, chạy một lần:

```sql
create table if not exists public.chat_messages (
  id bigint generated by default as identity primary key,
  sender_role text not null check (sender_role in ('vy', 'admin')),
  content text not null,
  created_at timestamptz not null default now()
);

create index if not exists chat_messages_created_at_idx
  on public.chat_messages (created_at desc);

alter table public.chat_messages enable row level security;

create table if not exists public.chat_message_reactions (
  message_id bigint references public.chat_messages(id) on delete cascade,
  role text not null check (role in ('vy', 'admin')),
  reaction text not null check (reaction in ('💗', '😂', '😮', '✨', '🥰')),
  updated_at timestamptz not null default now(),
  primary key (message_id, role)
);

alter table public.chat_message_reactions enable row level security;

create table if not exists public.schedule_entries (
  date_key date primary key,
  code text not null check (code in ('D', 'N', 'HC', '18', '9', 'eAD')),
  updated_at timestamptz not null default now()
);

alter table public.schedule_entries enable row level security;
```

Nếu bảng `schedule_entries` đã được tạo trước đây, chạy thêm hai dòng sau (một lần) để lưu được ca **HC**:

```sql
alter table public.schedule_entries drop constraint if exists schedule_entries_code_check;
alter table public.schedule_entries add constraint schedule_entries_code_check check (code in ('D', 'N', 'HC', '18', '9', 'eAD'));
```

Lịch của Vy được đồng bộ lên server mỗi khi Vy lưu ca mới. Trong góc của anh có thêm mục **Anh xem lịch của Vy** ở chế độ chỉ xem. Railway tự tạo bảng `schedule_entries` khi dùng PostgreSQL. Khi database chưa có dòng lịch, ứng dụng chỉ hiển thị lịch mẫu và không tự ghi lịch mẫu lên database. Nếu database tạm thời lỗi, lịch sẽ hiện trạng thái lỗi cùng nút tải lại, không hiển thị dữ liệu cũ như lịch mới nhất. PostgreSQL là bắt buộc cho production; môi trường local không có database chỉ lưu tạm trong bộ nhớ.

## Tính năng yêu thương

- Thẻ đếm ngày yêu nhau theo thời gian thực từ **03/11/2022**, có tổng số ngày và cột mốc tiếp theo ở cả luồng Vy và góc của anh.
- Chat có nhóm theo ngày, reaction 💗 và lịch sử đồng bộ server.
- Khi gọi có reaction bay trên màn hình, nút chụp ảnh và filter bám theo khuôn mặt (xem các mục bên dưới).
- Mood check-in của Vy được lưu cục bộ trên đúng thiết bị đó, không tự động tải ghi chú cá nhân lên server.

## Gọi video bằng LiveKit

Railway cần có đủ ba biến:

```text
LIVEKIT_URL=wss://ten-project.livekit.cloud
LIVEKIT_API_KEY=...
LIVEKIT_API_SECRET=...
```

Trong phần chat, Vy và anh có icon gọi thoại/gọi video ở góc trên. Lần đầu gọi, mỗi điện thoại cần cho phép camera và micro. LiveKit chỉ dùng để truyền cuộc gọi trực tiếp; app không tự lưu video cuộc gọi.

- **Đổ chuông:** máy người nhận có thông báo đẩy và, nếu đang mở app, màn hình **Cuộc gọi đến** hiện trong vài giây kể cả khi thông báo không tới.
- **Cuộc gọi nhỡ:** không bắt máy sau 45 giây hoặc người gọi cúp trước thì máy kia nhận thông báo "Cuộc gọi nhỡ" và khung chat ghi lại; bấm từ chối thì người gọi được báo ngay.
- **Filter:** nút *Hiệu ứng / Phông nền / Bộ lọc màu* mở khay filter, dùng được cả ở màn chuẩn bị gọi. Người kia nhìn thấy đúng hình có filter. Máy nào không gửi được video từ canvas thì app tự gửi camera gốc và báo cho bạn biết. Chuyển sang app khác trong lúc gọi thì tạm gửi camera gốc (hình không bị đứng).

## Máy ảnh filter

Nút 📸 (thanh trên cùng, cạnh ô chat, hoặc ở góc của anh) mở máy ảnh toàn màn hình: hơn 30 filter vẽ riêng cho app (cún, mèo, thỏ, vương miện, nón lá, mắt tim, cầu vồng, cặp đôi, cô dâu chú rể...), 8 tông màu, 8 kiểu phông nền, hẹn giờ 3/10 giây, đổi camera trước/sau. Chụp xong có thể lưu vào máy hoặc gửi thẳng vào khung chat.

Filter bám theo khuôn mặt nhờ MediaPipe Face Landmarker chạy ngay trên trình duyệt (tối đa 2 khuôn mặt, ảnh không gửi đi đâu); lần đầu cần mạng để tải thư viện/model từ CDN. Mã nguồn: `face-art.js` (hình vẽ filter), `face-filters.js` (nhận diện và ghép hình), `filter-tray.js`, `camera-studio.js`.

## Bản đồ "Tụi mình đang ở đâu"

Thẻ ở đầu trang của cả hai tài khoản: địa chỉ của hai người, khoảng cách, bản đồ, nút chỉ đường, nút nhờ người kia cập nhật, và **Lưu chỗ này** (đặt tên "Nhà Vy", "Công ty"… kèm số nhà/ngõ tự gõ để hiện đúng khi người kia ở đó).

- Mỗi người phải tự bấm **Bật chia sẻ vị trí** trên máy của mình; tắt chia sẻ thì vị trí bị xóa khỏi máy chủ. Chỉ hai tài khoản đăng nhập mới xem được.
- Web không chạy ngầm được trên iPhone: vị trí chỉ cập nhật khi app đang mở. Web cũng không đọc được dữ liệu của app *Tìm* (Find My).
- Địa chỉ tra từ OpenStreetMap (Nominatim) và bản đồ lấy từ máy chủ ô bản đồ của OpenStreetMap, nên tọa độ được gửi tới hai dịch vụ này. Ở Việt Nam, số nhà/ngõ đôi khi thiếu; có thể đặt thêm biến `GOONG_API_KEY` (goong.io) để lấy địa chỉ chi tiết hơn. Đặt `GEOCODING=off` để không tra địa chỉ.

## Ảnh nền của hai đứa

Ảnh đứng yên phía sau trang (tự đổi), nội dung trượt lên trên qua khung chữ trong mờ; chạm khoảng trống đầu trang để ngắm toàn màn hình, ghim một ảnh, chỉnh độ trong của khung chữ hoặc tắt. Ảnh **không nằm trong repo**: chúng ở bucket R2 riêng tư (`wallpapers/`) và chỉ tải được sau khi đăng nhập. Muốn đổi ảnh, chạy lại lệnh dưới với toàn bộ ảnh muốn giữ (không cần deploy):

```bash
node --env-file=.env scripts/upload-wallpapers.mjs <thư mục ảnh>
```

File `wallpapers.json` đặt trong thư mục ảnh (không bắt buộc) chọn thứ tự, tâm người `focusX`/`focusY` (0–1), phần bề ngang phải thấy được trên điện thoại `span` (0.3–1, mặc định 0.6) và chú thích `caption`.

## Kiểm tra thông báo

Mở mục **🔔 Thông báo tin nhắn & cuộc gọi** (dưới phần nhắc lịch, hoặc ở góc của anh): thấy máy mình và máy người kia đã bật chưa, bấm **Gửi thử**. App tự đăng ký lại âm thầm mỗi lần mở để tránh mất đăng ký. Trên iPhone phải **thêm app vào Màn hình chính** rồi bật thông báo trong app đó.

### Đổi ảnh của Vy

Mở file `avatar-config.js`, thay phần `DAN_LINK_ANH_CUA_VY_VAO_DAY` bằng đường dẫn HTTPS trực tiếp tới ảnh, ví dụ:

```js
export const AVATAR_IMAGE_URL = 'https://i.imgur.com/anh-cua-vy.jpg';
```

Ảnh cần để công khai và URL phải mở thẳng ra file ảnh (`.jpg`, `.png` hoặc `.webp`), không phải đường dẫn trang Google Drive/Facebook. Sau đó chạy build và deploy lại.

Tạo cặp VAPID trên máy tính:

```bash
npx web-push generate-vapid-keys --json
```

Trong Railway → service `lichptv` → **Variables**, thêm:

- `VAPID_PUBLIC_KEY`: giá trị `publicKey` vừa tạo.
- `VAPID_PRIVATE_KEY`: giá trị `privateKey` vừa tạo.
- `VAPID_EMAIL`: ví dụ `mailto:email-cua-ban@example.com`.

Redeploy app, sau đó trên iPhone mở app từ **Màn hình chính** và bấm **Bật nhắc**. iPhone sẽ hỏi quyền thông báo; chọn **Cho phép**.

## Đóng gói thành app iPhone có thông báo native

Để app nhắc lúc 06:00, 12:00 và 20:00 kể cả khi đã đóng, cần build bằng **macOS + Xcode**. Windows không thể xuất hoặc ký file iOS `.ipa`.

```bash
npm install
npm run build
npx cap add ios
npm run cap:sync
npm run ios
```

Trong Xcode, chọn iPhone của bạn làm thiết bị chạy, bật **Signing & Capabilities**, chọn Apple Developer Team rồi bấm **Run**. Lần đầu cần cấp quyền thông báo trên iPhone.

Sau khi bấm nút **Bật nhắc** trong app, app sẽ lập thông báo cục bộ:

- 06:00: lời chúc buổi sáng và lịch hôm nay của Vy.
- 12:00: lời chúc buổi trưa và nhắc Vy giữ sức.
- 20:00: lời chúc buổi tối và lịch ngày mai của Vy.

> Mỗi API riêng tư yêu cầu bearer session do server ký. Cờ đăng nhập trong trình duyệt không cấp quyền truy cập.

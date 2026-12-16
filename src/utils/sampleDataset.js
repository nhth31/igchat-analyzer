const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

function createSvgBlob(svg) {
  if (typeof Blob === 'undefined') return null;
  return new Blob([svg], { type: 'image/svg+xml' });
}

const SAMPLE_IMAGES = {
  'media/sample_coffee.svg': {
    mimeType: 'image/svg+xml',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480">
  <defs>
    <linearGradient id="bg1" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1c2420"/>
      <stop offset="100%" stop-color="#2e3b34"/>
    </linearGradient>
  </defs>
  <rect width="640" height="480" fill="url(#bg1)"/>
  <circle cx="490" cy="110" r="56" fill="#d97746" opacity="0.22"/>
  <ellipse cx="320" cy="348" rx="140" ry="26" fill="#0c0f0e" opacity="0.45"/>
  <path d="M220 205h172v92c0 46-38 82-86 82s-86-36-86-82v-92z" fill="#f3efe6"/>
  <path d="M392 224h26c22 0 38 16 38 36s-16 36-38 36h-26" fill="none" stroke="#f3efe6" stroke-width="18" stroke-linecap="round"/>
  <ellipse cx="306" cy="205" rx="86" ry="18" fill="#4e3426"/>
  <path d="M266 154c-10-18 8-30 2-46M308 148c-10-18 8-32 2-48M348 156c-10-18 8-28 2-42" fill="none" stroke="#edf2ee" stroke-width="5" stroke-linecap="round" opacity="0.45"/>
  <text x="40" y="438" fill="#9aa8a1" font-family="sans-serif" font-size="18">Cà phê sáng · Ảnh mẫu</text>
</svg>`,
  },
  'media/sample_rain_window.svg': {
    mimeType: 'image/svg+xml',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480">
  <defs>
    <linearGradient id="bg2" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#131a1d"/>
      <stop offset="100%" stop-color="#223136"/>
    </linearGradient>
  </defs>
  <rect width="640" height="480" fill="url(#bg2)"/>
  <rect x="110" y="64" width="420" height="320" rx="12" fill="#182328" stroke="#4e8f73" stroke-width="4" opacity="0.85"/>
  <line x1="320" y1="64" x2="320" y2="384" stroke="#4e8f73" stroke-width="3" opacity="0.6"/>
  <line x1="110" y1="224" x2="530" y2="224" stroke="#4e8f73" stroke-width="3" opacity="0.6"/>
  <g stroke="#9aa8a1" stroke-width="3" stroke-linecap="round" opacity="0.45">
    <line x1="160" y1="100" x2="145" y2="145"/><line x1="230" y1="120" x2="215" y2="165"/>
    <line x1="390" y1="95" x2="375" y2="140"/><line x1="455" y1="130" x2="440" y2="175"/>
    <line x1="190" y1="260" x2="175" y2="305"/><line x1="275" y1="250" x2="260" y2="295"/>
    <line x1="415" y1="265" x2="400" y2="310"/><line x1="480" y1="245" x2="465" y2="290"/>
  </g>
  <circle cx="240" cy="320" r="24" fill="#d97746" opacity="0.5"/>
  <text x="40" y="438" fill="#9aa8a1" font-family="sans-serif" font-size="18">Chiều mưa qua cửa sổ · Ảnh mẫu</text>
</svg>`,
  },
  'media/sample_dalat_hills.svg': {
    mimeType: 'image/svg+xml',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#283631"/>
      <stop offset="65%" stop-color="#4e7060"/>
      <stop offset="100%" stop-color="#d97746"/>
    </linearGradient>
  </defs>
  <rect width="640" height="480" fill="url(#sky)"/>
  <circle cx="470" cy="148" r="44" fill="#f3efe6" opacity="0.85"/>
  <path d="M0 320 Q160 230 320 295 T640 270 L640 480 L0 480 Z" fill="#1e2d26"/>
  <path d="M0 370 Q200 300 400 355 T640 335 L640 480 L0 480 Z" fill="#131c18"/>
  <g fill="#0c120f">
    <polygon points="110,360 132,285 154,360"/>
    <polygon points="165,372 184,308 203,372"/>
    <polygon points="505,365 528,280 551,365"/>
  </g>
  <text x="40" y="438" fill="#edf2ee" font-family="sans-serif" font-size="18">Đồi thông Đà Lạt · Ảnh mẫu</text>
</svg>`,
  },
  'media/sample_notebook.svg': {
    mimeType: 'image/svg+xml',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 480">
  <rect width="640" height="480" fill="#18201d"/>
  <rect x="150" y="70" width="340" height="330" rx="10" fill="#f6f3ec"/>
  <rect x="150" y="70" width="28" height="330" rx="4" fill="#d97746"/>
  <g stroke="#c8c0af" stroke-width="2">
    <line x1="210" y1="130" x2="450" y2="130"/>
    <line x1="210" y1="175" x2="450" y2="175"/>
    <line x1="210" y1="220" x2="450" y2="220"/>
    <line x1="210" y1="265" x2="410" y2="265"/>
    <line x1="210" y1="310" x2="375" y2="310"/>
  </g>
  <rect x="210" y="102" width="120" height="14" rx="4" fill="#3a7059"/>
  <text x="40" y="444" fill="#9aa8a1" font-family="sans-serif" font-size="18">Phác thảo ý tưởng · Ảnh mẫu</text>
</svg>`,
  },
};

function utcMs(year, monthIndex, day, hour = 9, minute = 0) {
  return Date.UTC(year, monthIndex, day, hour - 7, minute, 0, 0);
}

function buildConversationMessages(baseStartMs, dayScripts) {
  const messages = [];
  for (const script of dayScripts) {
    const dayBase = baseStartMs + script.dayOffset * DAY_MS;
    let cursor = dayBase + (script.startHour ?? 9) * HOUR_MS + (script.startMinute ?? 0) * MINUTE_MS;

    for (const item of script.turns) {
      cursor += (item.gapMinutes ?? 2) * MINUTE_MS;
      const msg = {
        sender_name: item.sender,
        timestamp_ms: cursor,
      };
      if (item.content !== undefined) msg.content = item.content;
      if (item.reactions) msg.reactions = item.reactions;
      if (item.share) msg.share = item.share;
      if (item.call_duration !== undefined) msg.call_duration = item.call_duration;
      if (item.photos) {
        msg.photos = item.photos.map((uri) => ({ uri, creation_timestamp: Math.floor(cursor / 1000) }));
      }
      messages.push(msg);
    }
  }
  return messages.sort((a, b) => a.timestamp_ms - b.timestamp_ms);
}

function buildMinhAnhConversation() {
  const id = 'sample_minh_anh';
  const baseStartMs = utcMs(2026, 7, 25, 0, 0); // 2026-08-25 00:00 +07:00

  const dayScripts = [
    {
      dayOffset: 0,
      startHour: 9,
      startMinute: 12,
      turns: [
        { sender: 'Minh Anh', gapMinutes: 0, content: 'Sáng nay trời mát quá, đi làm chưa? ☕' },
        { sender: 'Bạn', gapMinutes: 3, content: 'Mình vừa tới văn phòng nè, đang pha ly cà phê sữa đá' },
        { sender: 'Minh Anh', gapMinutes: 2, content: 'Chụp xem góc bàn làm việc hôm nay coi nào 😂', reactions: [{ reaction: '❤️', actor: 'Bạn' }] },
        { sender: 'Bạn', gapMinutes: 4, content: 'Đây nè, nắng chiếu ngay bàn luôn ✨', photos: ['media/sample_coffee.svg'] },
        { sender: 'Minh Anh', gapMinutes: 2, content: 'Xinh xỉu, chiều rảnh ghé quán quen ngồi xíu không?' },
        { sender: 'Bạn', gapMinutes: 5, content: 'Okela luôn, tầm 6h mình tan làm nha' },
      ],
    },
    {
      dayOffset: 1,
      startHour: 21,
      startMinute: 15,
      turns: [
        { sender: 'Bạn', gapMinutes: 0, content: 'Về tới nhà chưa bạn ơi?' },
        { sender: 'Minh Anh', gapMinutes: 6, content: 'Vừa về tới luôn, hôm nay nói chuyện vui ghê 🥺' },
        { sender: 'Bạn', gapMinutes: 2, content: 'Công nhận, lâu rồi mới ngồi tâm sự kỹ vậy' },
        { sender: 'Minh Anh', gapMinutes: 3, content: 'Gửi bạn playlist hồi nãy mình nhắc tới nè 🎵', share: { link: 'https://open.spotify.com/playlist/sample-late-night', share_text: 'Nhạc chill đêm khuya' } },
        { sender: 'Bạn', gapMinutes: 4, content: 'Để bật nghe liền trước khi ngủ, cảm ơn nhiều nha ❤️' },
      ],
    },
    {
      dayOffset: 2,
      startHour: 12,
      startMinute: 20,
      turns: [
        { sender: 'Minh Anh', gapMinutes: 0, content: 'Trưa nay ăn gì thế?' },
        { sender: 'Bạn', gapMinutes: 8, content: 'Bún chả với đồng nghiệp, còn bạn?' },
        { sender: 'Minh Anh', gapMinutes: 3, content: 'Mình ăn cơm tấm gần công ty, nay đông dã man 😂' },
      ],
    },
    {
      dayOffset: 3,
      startHour: 3,
      startMinute: 40,
      turns: [
        { sender: 'Minh Anh', gapMinutes: 0, content: 'Ê còn thức không, ngoài trời mưa to quá 🌧️' },
        { sender: 'Bạn', gapMinutes: 5, content: 'Còn nè, đang đọc nốt mấy trang sách' },
        { sender: 'Minh Anh', gapMinutes: 2, content: 'Nghe tiếng mưa rơi thích thật sự', photos: ['media/sample_rain_window.svg'] },
        { sender: 'Bạn', gapMinutes: 3, content: 'Ngủ sớm đi mai còn đi làm đó bạn ơi 😅' },
        { sender: 'Minh Anh', gapMinutes: 2, content: 'Ừa chúc ngủ ngon nha ✨', reactions: [{ reaction: '❤️', actor: 'Bạn' }] },
      ],
    },
    {
      dayOffset: 4,
      startHour: 19,
      startMinute: 5,
      turns: [
        { sender: 'Bạn', gapMinutes: 0, content: 'Tối nay có coi phim gì mới không?' },
        { sender: 'Minh Anh', gapMinutes: 11, content: 'Đang định xem lại mấy tập phim cũ nè' },
        { sender: 'Bạn', gapMinutes: 2, content: 'Gọi xíu không, kể chuyện hôm nay nghe với' },
        { sender: 'Bạn', gapMinutes: 1, content: 'Cuộc gọi thoại 24 phút', call_duration: 1440 },
        { sender: 'Minh Anh', gapMinutes: 2, content: 'Chúc ngủ ngon nha, mai gặp!' },
      ],
    },
    {
      dayOffset: 5,
      startHour: 10,
      startMinute: 10,
      turns: [
        { sender: 'Minh Anh', gapMinutes: 0, content: 'Cuối tuần này đi chụp ảnh phim không?' },
        { sender: 'Bạn', gapMinutes: 4, content: 'Đi chứ! Để mình mang thêm cuộn film màu mới mua 📸' },
        { sender: 'Minh Anh', gapMinutes: 3, content: 'Tuyệt vời, hẹn 8h sáng thứ Bảy nha' },
      ],
    },
    {
      dayOffset: 6,
      startHour: 8,
      startMinute: 25,
      turns: [
        { sender: 'Bạn', gapMinutes: 0, content: 'Mình tới đầu hẻm rồi nè' },
        { sender: 'Minh Anh', gapMinutes: 1, content: 'Xuống liền đâyyy 🏃‍♀️' },
        { sender: 'Bạn', gapMinutes: 185, content: 'Mấy tấm hôm nay ánh sáng đẹp quá trời ✨' },
        { sender: 'Minh Anh', gapMinutes: 12, content: 'Đợi đi tráng film xong mình gửi qua liền nha ❤️' },
      ],
    },
    {
      dayOffset: 7,
      startHour: 20,
      startMinute: 45,
      turns: [
        { sender: 'Minh Anh', gapMinutes: 0, content: 'Có ảnh tráng rồi nè! Nhìn màu thích mê 😭✨', photos: ['media/sample_dalat_hills.svg'] },
        { sender: 'Bạn', gapMinutes: 2, content: 'Trời ơi xuất sắc luôn á!!', reactions: [{ reaction: '😍', actor: 'Minh Anh' }] },
        { sender: 'Minh Anh', gapMinutes: 3, content: 'Lần sau đi xa hơn chút nữa nha' },
      ],
    },
    {
      dayOffset: 8,
      startHour: 15,
      startMinute: 30,
      turns: [
        { sender: 'Bạn', gapMinutes: 0, content: 'Chiều nay chạy deadline căng quá ☕' },
        { sender: 'Minh Anh', gapMinutes: 7, content: 'Cố lên nha, xong việc tự thưởng ly trà sữa đi 😂' },
        { sender: 'Bạn', gapMinutes: 4, content: 'Chắc chắn rồi, tối nay ăn gì bù sức đây' },
      ],
    },
    {
      dayOffset: 9,
      startHour: 22,
      startMinute: 15,
      turns: [
        { sender: 'Minh Anh', gapMinutes: 0, content: 'Mới tìm được bài viết này hay lắm nè', share: { link: 'https://www.instagram.com/p/sample-coffee-corner/', share_text: 'Quán cà phê nép mình trong hẻm nhỏ' } },
        { sender: 'Bạn', gapMinutes: 5, content: 'Nhìn ấm cúng ghê, lưu lại cuối tuần ghé thử liền!' },
        { sender: 'Minh Anh', gapMinutes: 2, content: 'Chốt kèo nha ☕✨' },
      ],
    },
    {
      dayOffset: 10,
      startHour: 9,
      startMinute: 50,
      turns: [
        { sender: 'Bạn', gapMinutes: 0, content: 'Chào buổi sáng, hôm nay có lịch họp nhiều không?' },
        { sender: 'Minh Anh', gapMinutes: 14, content: 'Có hai buổi sáng thôi, chiều rảnh hơn chút' },
        { sender: 'Bạn', gapMinutes: 3, content: 'Vậy tốt rồi, nhớ ăn trưa đúng giờ nha' },
      ],
    },
    {
      dayOffset: 11,
      startHour: 21,
      startMinute: 40,
      turns: [
        { sender: 'Minh Anh', gapMinutes: 0, content: 'Hôm nay đọc được câu này tự nhiên nhớ tới cuộc nói chuyện hôm trước' },
        { sender: 'Bạn', gapMinutes: 4, content: 'Câu gì thế, kể nghe với' },
        { sender: 'Minh Anh', gapMinutes: 3, content: '“Những ngày bình thường nhất lại là những ngày mình nhớ lâu nhất.” 🥺' },
        { sender: 'Bạn', gapMinutes: 2, content: 'Nghe dịu dàng thật sự ❤️', reactions: [{ reaction: '❤️', actor: 'Minh Anh' }] },
      ],
    },
    {
      dayOffset: 12,
      startHour: 18,
      startMinute: 15,
      turns: [
        { sender: 'Bạn', gapMinutes: 0, content: 'Tối nay đi ăn bún bò không?' },
        { sender: 'Minh Anh', gapMinutes: 5, content: 'Đi liền, đang đói meo luôn 😂' },
        { sender: 'Bạn', gapMinutes: 2, content: '15 phút nữa mình qua đón nha' },
      ],
    },
    {
      dayOffset: 13,
      startHour: 4,
      startMinute: 10,
      turns: [
        { sender: 'Bạn', gapMinutes: 0, content: 'Dậy sớm làm ly cà phê viết note nè ☕', photos: ['media/sample_notebook.svg'] },
        { sender: 'Minh Anh', gapMinutes: 190, content: 'Ủa dậy từ 4h sáng luôn hả trời 😂' },
        { sender: 'Bạn', gapMinutes: 4, content: 'Tỉnh giấc sớm nên ngồi viết luôn cho yên tĩnh' },
      ],
    },
    // Short break, then resume in September & October
    {
      dayOffset: 16,
      startHour: 11,
      startMinute: 20,
      turns: [
        { sender: 'Minh Anh', gapMinutes: 0, content: 'Tuần này bận quá nay mới ngoi lên nhắn được nè 😅' },
        { sender: 'Bạn', gapMinutes: 6, content: 'Không sao đâu, bên này cũng quay cuồng với dự án mới' },
        { sender: 'Minh Anh', gapMinutes: 3, content: 'Cuối tuần làm bữa cơm nhà không?' },
        { sender: 'Bạn', gapMinutes: 2, content: 'Quá hợp lý luôn, để mình phụ đi chợ!' },
      ],
    },
    {
      dayOffset: 19,
      startHour: 20,
      startMinute: 0,
      turns: [
        { sender: 'Bạn', gapMinutes: 0, content: 'Mưa nữa rồi, nhớ mang áo mưa nhé' },
        { sender: 'Minh Anh', gapMinutes: 8, content: 'May quá có mang sẵn trong cốp xe rồi ❤️' },
        { sender: 'Bạn', gapMinutes: 3, content: 'Về tới nơi nhắn mình một tiếng nha' },
        { sender: 'Minh Anh', gapMinutes: 25, content: 'Về tới nhà an toàn rồi nè!' },
      ],
    },
    {
      dayOffset: 23,
      startHour: 14,
      startMinute: 15,
      turns: [
        { sender: 'Minh Anh', gapMinutes: 0, content: 'Tháng sau nhóm mình rủ đi Đà Lạt đó, bạn đi được không?' },
        { sender: 'Bạn', gapMinutes: 4, content: 'Đi chứ! Mình xin nghỉ phép thứ Sáu luôn cho thoải mái 🌲' },
        { sender: 'Minh Anh', gapMinutes: 2, content: 'Tuyệt vời, để vào nhóm bàn lịch trình nhé ✨' },
      ],
    },
    {
      dayOffset: 28,
      startHour: 22,
      startMinute: 30,
      turns: [
        { sender: 'Bạn', gapMinutes: 0, content: 'Nghe lại bài nhạc hôm trước vẫn thấy hay ghê 🎵' },
        { sender: 'Minh Anh', gapMinutes: 3, content: 'Gu nhạc giống nhau ghê ha 😂❤️' },
        { sender: 'Bạn', gapMinutes: 2, content: 'Cuối tuần này ghé quán cũ uống cà phê tiếp nha ☕' },
        { sender: 'Minh Anh', gapMinutes: 1, content: 'Okela luôn nè ✨', photos: ['media/sample_coffee.svg'] },
      ],
    },
    {
      dayOffset: 34,
      startHour: 9,
      startMinute: 45,
      turns: [
        { sender: 'Minh Anh', gapMinutes: 0, content: 'Chúc ngày mới vui vẻ nha!' },
        { sender: 'Bạn', gapMinutes: 5, content: 'Cảm ơn Minh Anh, hôm nay nhiều năng lượng nhé ✨' },
        { sender: 'Minh Anh', gapMinutes: 2, content: 'Chắc chắn rồi ❤️' },
      ],
    },
    {
      dayOffset: 40,
      startHour: 21,
      startMinute: 10,
      turns: [
        { sender: 'Bạn', gapMinutes: 0, content: 'Vừa xem lại mấy tấm ảnh chụp chung từ hồi tháng 8 tới giờ' },
        { sender: 'Minh Anh', gapMinutes: 4, content: 'Nhanh ghê ha, mới đó mà sắp hết năm rồi 🥺' },
        { sender: 'Bạn', gapMinutes: 2, content: 'Thêm nhiều kỷ niệm nữa nha ✨', reactions: [{ reaction: '❤️', actor: 'Minh Anh' }] },
      ],
    },
  ];

  const messages = buildConversationMessages(baseStartMs, dayScripts);
  return {
    id,
    folderName: id,
    title: 'Minh Anh',
    participants: [{ name: 'Bạn' }, { name: 'Minh Anh' }],
    sourcePath: 'sample/minh_anh',
    messageCount: messages.length,
    lastTimestamp: messages.at(-1)?.timestamp_ms ?? null,
    messages,
  };
}

function buildDaLatGroupConversation() {
  const id = 'sample_hoi_da_lat';
  const baseStartMs = utcMs(2026, 8, 18, 0, 0); // 2026-09-18 00:00 +07:00

  const dayScripts = [
    {
      dayOffset: 0,
      startHour: 20,
      startMinute: 0,
      turns: [
        { sender: 'Khánh Linh', gapMinutes: 0, content: 'Mọi người ơi tháng sau đi Đà Lạt nha! 🌲' },
        { sender: 'Hoàng Nam', gapMinutes: 2, content: 'Chốt luôn, mình thèm không khí lạnh quá rồi 😂' },
        { sender: 'Tú Anh', gapMinutes: 4, content: 'Ai đặt vé xe với homestay đây?' },
        { sender: 'Bạn', gapMinutes: 3, content: 'Để mình tìm mấy căn homestay view đồi thông cho nhé ✨' },
        { sender: 'Khánh Linh', gapMinutes: 2, content: 'Quá đỉnh luôn ❤️', reactions: [{ reaction: '👍', actor: 'Hoàng Nam' }] },
      ],
    },
    {
      dayOffset: 2,
      startHour: 12,
      startMinute: 35,
      turns: [
        { sender: 'Bạn', gapMinutes: 0, content: 'Tìm được căn này xinh lắm nè mọi người', share: { link: 'https://www.instagram.com/p/sample-dalat-cabin/', share_text: 'Homestay gỗ giữa rừng thông Đà Lạt' } },
        { sender: 'Tú Anh', gapMinutes: 5, content: 'Ôi ban công nhìn ra thung lũng mê quá 😍' },
        { sender: 'Hoàng Nam', gapMinutes: 3, content: 'Chốt căn này đi, tối nướng BBQ ngoài sân là hết bài!' },
        { sender: 'Khánh Linh', gapMinutes: 2, content: 'Đã đặt cọc xong xuôi rồi nha cả nhà 🎉' },
      ],
    },
    {
      dayOffset: 6,
      startHour: 19,
      startMinute: 20,
      turns: [
        { sender: 'Tú Anh', gapMinutes: 0, content: 'Mọi người nhớ mang áo ấm nha, nghe bảo tối xuống 14 độ đó' },
        { sender: 'Hoàng Nam', gapMinutes: 4, content: 'Okela đã chuẩn bị sẵn hai cái áo khoác dày rồi 😂' },
        { sender: 'Bạn', gapMinutes: 3, content: 'Mình mang thêm máy ảnh chụp cho cả nhóm nhé 📸' },
      ],
    },
    {
      dayOffset: 12,
      startHour: 7,
      startMinute: 15,
      turns: [
        { sender: 'Khánh Linh', gapMinutes: 0, content: 'Tới nơi rồi nè! Sương mù đẹp xỉu ✨', photos: ['media/sample_dalat_hills.svg'] },
        { sender: 'Hoàng Nam', gapMinutes: 2, content: 'Đi ăn bánh ướt lòng gà liền thôi đói quá 😂' },
        { sender: 'Bạn', gapMinutes: 3, content: 'Quán đầu dốc thẳng tiến nha mọi người ☕' },
        { sender: 'Tú Anh', gapMinutes: 5, content: 'Chuyến đi này quá xứng đáng ❤️' },
      ],
    },
  ];

  const messages = buildConversationMessages(baseStartMs, dayScripts);
  return {
    id,
    folderName: id,
    title: 'Hội đi Đà Lạt 🌲',
    participants: [
      { name: 'Bạn' },
      { name: 'Khánh Linh' },
      { name: 'Hoàng Nam' },
      { name: 'Tú Anh' },
    ],
    sourcePath: 'sample/hoi_da_lat',
    messageCount: messages.length,
    lastTimestamp: messages.at(-1)?.timestamp_ms ?? null,
    messages,
  };
}

function buildAnhKhoaConversation() {
  const id = 'sample_anh_khoa';
  const baseStartMs = utcMs(2026, 9, 1, 0, 0); // 2026-10-01 00:00 +07:00

  const dayScripts = [
    {
      dayOffset: 0,
      startHour: 10,
      startMinute: 5,
      turns: [
        { sender: 'Anh Khoa', gapMinutes: 0, content: 'Em xem giúp anh bản layout trang chủ mới gửi nhé' },
        { sender: 'Bạn', gapMinutes: 12, content: 'Em vừa xem qua rồi ạ, phần chữ tiêu đề nhìn rất gọn và dễ đọc' },
        { sender: 'Anh Khoa', gapMinutes: 4, content: 'Anh có phác thêm phần ghi chú bên dưới nè', photos: ['media/sample_notebook.svg'] },
        { sender: 'Bạn', gapMinutes: 6, content: 'Dạ em thấy hợp lý rồi, để em dựng bản demo gửi anh chiều nay nha 👍' },
      ],
    },
    {
      dayOffset: 3,
      startHour: 16,
      startMinute: 20,
      turns: [
        { sender: 'Bạn', gapMinutes: 0, content: 'Em gửi anh link xem thử giao diện mới ạ', share: { link: 'https://example.com/preview-layout', share_text: 'Bản dựng thử giao diện' } },
        { sender: 'Anh Khoa', gapMinutes: 18, content: 'Mượt rồi em ơi, màu sắc dịu mắt lắm ✨', reactions: [{ reaction: '❤️', actor: 'Bạn' }] },
        { sender: 'Bạn', gapMinutes: 5, content: 'Dạ cảm ơn anh, có gì cần chỉnh anh cứ nhắn em nhé!' },
      ],
    },
  ];

  const messages = buildConversationMessages(baseStartMs, dayScripts);
  return {
    id,
    folderName: id,
    title: 'Anh Khoa · Thiết kế',
    participants: [{ name: 'Bạn' }, { name: 'Anh Khoa' }],
    sourcePath: 'sample/anh_khoa',
    messageCount: messages.length,
    lastTimestamp: messages.at(-1)?.timestamp_ms ?? null,
    messages,
  };
}

export function createSampleDataset() {
  const conversations = [
    buildMinhAnhConversation(),
    buildDaLatGroupConversation(),
    buildAnhKhoaConversation(),
  ];

  const media = [];
  for (const conversation of conversations) {
    const seenPaths = new Set();
    for (const message of conversation.messages) {
      for (const photo of message.photos || []) {
        if (!photo?.uri || seenPaths.has(photo.uri)) continue;
        seenPaths.add(photo.uri);
        const asset = SAMPLE_IMAGES[photo.uri];
        if (!asset) continue;
        media.push({
          conversationId: conversation.id,
          path: photo.uri,
          mimeType: asset.mimeType,
          blob: createSvgBlob(asset.svg),
        });
      }
    }
  }

  return {
    conversations,
    media,
    errors: [],
  };
}

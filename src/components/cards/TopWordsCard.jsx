export default function TopWordsCard({ vocabulary = { topWords: [], topEmojis: [] } }) {
  const words = vocabulary.topWords || [];
  const emojis = vocabulary.topEmojis || [];
  return (
    <section className="vocabulary-card" aria-labelledby="vocabulary-title">
      <div className="section-title-line">
        <div>
          <p className="analysis-kicker">Ngôn ngữ thường trở lại</p>
          <h2 id="vocabulary-title">Những từ hay xuất hiện</h2>
        </div>
      </div>
      {words.length ? (
        <ol className="word-list">
          {words.slice(0, 10).map(({ term, count }, index) => (
            <li key={term}>
              <span className="word-rank">{String(index + 1).padStart(2, '0')}</span>
              <span className="word-term">{term}</span>
              <span className="word-count">{count.toLocaleString('vi-VN')}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="card-empty-state">Chưa đủ nội dung để rút ra từ thường gặp.</p>
      )}
      <div className="emoji-section">
        <h3>Biểu tượng cảm xúc</h3>
        {emojis.length ? (
          <div className="emoji-list">
            {emojis.slice(0, 8).map(({ term, count }) => <span key={term} title={`${count} lần`}>{term}<small>{count}</small></span>)}
          </div>
        ) : <p className="card-empty-state">Chưa có biểu tượng cảm xúc trong nội dung văn bản.</p>}
      </div>
      <p className="vocabulary-note">Thông báo hệ thống và từ phổ biến được bỏ qua; thống kê này chỉ đếm nội dung, không diễn giải cảm xúc.</p>
    </section>
  );
}

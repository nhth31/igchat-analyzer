import { useI18n } from '../../hooks/useI18n.js';

export default function TopWordsCard({ vocabulary = { topWords: [], topEmojis: [] } }) {
  const { t, formatNumber } = useI18n();
  const words = vocabulary.topWords || [];
  const emojis = vocabulary.topEmojis || [];
  return (
    <section className="vocabulary-card" aria-labelledby="vocabulary-title">
      <div className="section-title-line">
        <div>
          <p className="analysis-kicker">{t('vocab.kicker')}</p>
          <h2 id="vocabulary-title">{t('vocab.title')}</h2>
        </div>
      </div>
      {words.length ? (
        <ol className="word-list">
          {words.slice(0, 10).map(({ term, count }, index) => (
            <li key={term}>
              <span className="word-rank">{String(index + 1).padStart(2, '0')}</span>
              <span className="word-term">{term}</span>
              <span className="word-count">{formatNumber(count)}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="card-empty-state">{t('vocab.emptyWords')}</p>
      )}
      <div className="emoji-section">
        <h3>{t('vocab.emojiTitle')}</h3>
        {emojis.length ? (
          <div className="emoji-list">
            {emojis.slice(0, 8).map(({ term, count }) => (
              <span key={term} title={t('vocab.timesTitle', { count: formatNumber(count) })}>
                {term}<small>{count}</small>
              </span>
            ))}
          </div>
        ) : <p className="card-empty-state">{t('vocab.emptyEmojis')}</p>}
      </div>
      <p className="vocabulary-note">{t('vocab.note')}</p>
    </section>
  );
}

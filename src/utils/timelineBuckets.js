export const AUTO_WEEKLY_THRESHOLD = 180;
export const AUTO_MONTHLY_THRESHOLD = 730;
export const PICKER_WINDOW_SIZE = 120;

function setOwn(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

export function getSenderCount(item, name) {
  const bySender = item?.bySender;
  return bySender && Object.hasOwn(bySender, name) ? Number(bySender[name] || 0) : 0;
}

export function defaultTimelineGranularity(dayCount) {
  const count = Number(dayCount) || 0;
  if (count > AUTO_MONTHLY_THRESHOLD) return 'monthly';
  if (count > AUTO_WEEKLY_THRESHOLD) return 'weekly';
  return 'daily';
}

function weekStartKey(dayKey) {
  const [year, month, day] = String(dayKey || '').split('-').map(Number);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return dayKey;
  const date = new Date(Date.UTC(year, month - 1, day));
  const mondayOffset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - mondayOffset);
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const EN_MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function aggregateTimelineBuckets(days = [], participants = [], granularity = 'daily', lang = 'vi') {
  const list = Array.isArray(days) ? days : [];
  if (!list.length) return [];

  if (granularity !== 'weekly' && granularity !== 'monthly') {
    return list.map((day) => ({
      ...day,
      firstActiveKey: day.daily > 0 ? day.key : '',
    }));
  }

  const firstYear = String(list[0]?.key || '').slice(0, 4);
  const lastYear = String(list[list.length - 1]?.key || '').slice(0, 4);
  const multiYear = firstYear !== lastYear;
  const names = Array.isArray(participants) ? participants : [];

  const buckets = [];
  let current = null;

  for (let i = 0; i < list.length; i++) {
    const day = list[i];
    if (!day?.key) continue;

    const bucketId = granularity === 'monthly'
      ? day.key.slice(0, 7)
      : weekStartKey(day.key);

    if (!current || current._bucketId !== bucketId) {
      let shortDate;
      let dateLabel;
      if (granularity === 'monthly') {
        const [y, m] = bucketId.split('-');
        const monthNum = Number(m);
        shortDate = `${m}/${String(y).slice(2)}`;
        dateLabel = lang === 'en'
          ? `${EN_MONTH_SHORT[monthNum - 1] || m} ${y}`
          : `Tháng ${monthNum}/${y}`;
      } else {
        const [y, m, d] = bucketId.split('-');
        shortDate = multiYear ? `${d}/${m}/${String(y).slice(2)}` : `${d}/${m}`;
        dateLabel = day.date;
      }

      current = {
        _bucketId: bucketId,
        key: `${granularity === 'monthly' ? 'month' : 'week'}:${bucketId}`,
        date: dateLabel,
        _startDate: day.date,
        _endDate: day.date,
        shortDate,
        daily: 0,
        cumulative: 0,
        firstActiveKey: '',
        bySender: {},
      };
      for (let p = 0; p < names.length; p++) {
        setOwn(current.bySender, names[p], 0);
      }
      buckets.push(current);
    }

    current.daily += Number(day.daily || 0);
    current.cumulative = Number(day.cumulative || 0);
    current._endDate = day.date;
    if (granularity === 'weekly') {
      current.date = current._startDate === current._endDate
        ? current._startDate
        : `${current._startDate} – ${current._endDate}`;
    }
    if (!current.firstActiveKey && day.daily > 0) {
      current.firstActiveKey = day.key;
    }
    for (let p = 0; p < names.length; p++) {
      const name = names[p];
      setOwn(current.bySender, name, getSenderCount(current, name) + getSenderCount(day, name));
    }
  }

  for (let i = 0; i < buckets.length; i++) {
    delete buckets[i]._bucketId;
    delete buckets[i]._startDate;
    delete buckets[i]._endDate;
  }

  return buckets;
}

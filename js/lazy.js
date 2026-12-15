// تحميل المكتبات الكبيرة عند الحاجة فقط (الرسوم، Excel، PDF)
const cache = {};
export function loadScript(src) {
  return cache[src] ||= new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => { delete cache[src]; rej(new Error('load ' + src)); };
    document.head.append(s);
  });
}

// مشاركة ملف (واتساب، إيميل...) أو تحميله
export async function shareOrDownload(blob, filename, title) {
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title }); return 'shared'; }
    catch (e) { if (e.name === 'AbortError') return 'cancelled'; }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'downloaded';
}

/* 兴趣卡 · 大厅首页：动态二维码、复制网址、进场提示 */
(function () {
  'use strict';

  const $ = (selector) => document.querySelector(selector);
  const lanUrl = $('#lanUrl');
  const copyBtn = $('#copyUrlBtn');
  const toast = $('#toast');
  const qrImg = $('.qr-card img');
  let toastTimer = 0;

  function showToast(text) {
    if (!toast) return;
    toast.textContent = text;
    toast.classList.add('is-visible');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 1800);
  }

  function buildQrImage(text) {
    if (typeof window.qrcode !== 'function') return '';
    try {
      const qr = window.qrcode(0, 'M');
      qr.addData(text);
      qr.make();

      const count = qr.getModuleCount();
      const margin = 4;
      const side = count + margin * 2;
      let path = '';

      for (let row = 0; row < count; row += 1) {
        for (let col = 0; col < count; col += 1) {
          if (qr.isDark(row, col)) {
            path += `M${col + margin} ${row + margin}h1v1h-1z`;
          }
        }
      }

      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges"><rect width="${side}" height="${side}" fill="#fff9ee"/><path fill="#2b1710" d="${path}"/></svg>`;
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    } catch (error) {
      return '';
    }
  }

  async function refreshLanUrl() {
    // 通过 localhost 打开时向服务端要局域网 IP；其他情况沿用当前地址。
    // 站点可能部署在子路径（例如 username.github.io/repo/），所以要把路径也算进根地址
    let base = window.location.origin + window.location.pathname.replace(/index\.html$/, '');
    if (['localhost', '127.0.0.1', '::1'].includes(window.location.hostname)) {
      try {
        const response = await fetch('/api/info', { cache: 'no-store' });
        if (response.ok) {
          const info = await response.json();
          if (info && Array.isArray(info.urls) && info.urls.length > 0) {
            base = info.urls[0].replace(/\/$/, '');
          }
        }
      } catch (error) {
        /* 保留静态兜底地址与二维码 */
      }
    }
    const target = `${base.replace(/\/$/, '')}/`;
    if (lanUrl) lanUrl.textContent = target;
    if (qrImg) {
      const qrImage = buildQrImage(target);
      if (qrImage) qrImg.src = qrImage;
    }
  }

  async function copyLanUrl() {
    const text = (lanUrl && lanUrl.textContent ? lanUrl.textContent : '').trim();
    if (!text) return;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        textarea.remove();
      }
      showToast('手机访问网址已复制');
    } catch (error) {
      showToast('复制失败，请手动记下网址');
    }
  }

  // 公网访问（如 GitHub Pages）时，“连同一个 Wi‑Fi”的说明就不对了，换成扫码即玩的说法
  function adaptAsideCopy() {
    const host = window.location.hostname;
    const isLan = ['localhost', '127.0.0.1', '::1'].includes(host) ||
      /^192\.168\./.test(host) || /^10\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host);
    if (isLan) return;
    const desc = document.querySelector('.aside-desc');
    if (desc) desc.textContent = '不用连同一个 Wi‑Fi，电脑也不用开着。手机扫码或在浏览器输入网址，就能打开这五款小游戏。';
    const steps = document.querySelectorAll('.aside-steps span');
    const lines = ['用手机扫一扫上方二维码', '把网址添加到主屏幕', '挑一局，点进去就玩'];
    steps.forEach((el, i) => {
      if (i >= lines.length) return;
      el.innerHTML = `<b>0${i + 1}</b> ${lines[i]}`;
    });
  }

  if (copyBtn) copyBtn.addEventListener('click', copyLanUrl);
  adaptAsideCopy();
  refreshLanUrl();
})();

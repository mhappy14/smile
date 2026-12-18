/* 공통 상단 메뉴(nav.html) 드롭다운 로더: 모든 페이지에서 /nav.html 1곳만 수정해 메뉴 관리 */
(() => {
  const FALLBACK_NAV =
    '<nav class="site-nav site-nav-dd" aria-label="사이트 이동">' +
      '<button type="button" class="site-nav-toggle" aria-haspopup="menu" aria-expanded="false">' +
        '<span class="site-nav-label">메뉴</span>' +
        '<span class="site-nav-caret" aria-hidden="true">▾</span>' +
      '</button>' +
      '<div class="site-nav-menu" role="menu">' +
        '<a role="menuitem" href="/영어/english.html" title="영·한 스크립트 듣기">영어</a>' +
        '<a role="menuitem" href="/회화/chunks.html" title="영어 청크 회화">회화</a>' +
        '<a role="menuitem" href="/전공/major.html" title="기술사 기출문제 전공 학습">전공</a>' +
        '<a role="menuitem" href="/경제/economy.html" title="매크로 지표 · 투자 대시보드">경제</a>' +
      '</div>' +
    '</nav>';

  const STYLE_ID = 'site-nav-dropdown-style';
  let activeDropdown = null;
  let globalEventsBound = false;

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      .site-nav.site-nav-dd {
        position: relative;
        display: inline-flex;
        align-items: center;
        padding: 0 !important;
        border: none !important;
        background: transparent !important;
        gap: 0 !important;
      }
      .site-nav-toggle {
        appearance: none;
        -webkit-appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        height: 28px;
        padding: 0 9px;
        border: 1px solid var(--border, #d1d5db);
        border-radius: 6px;
        background: var(--chip-bg, #eef2f7);
        color: var(--text, #111827);
        font-family: inherit;
        font-size: 11.5px;
        font-weight: 700;
        letter-spacing: -0.03em;
        line-height: 1;
        white-space: nowrap;
        cursor: pointer;
        transition: border-color 0.14s ease, background-color 0.14s ease;
      }
      .site-nav-toggle:hover,
      .site-nav-toggle[aria-expanded="true"] {
        border-color: var(--accent-border, var(--accent, #3b82f6));
      }
      .site-nav-caret {
        font-size: 10px;
        opacity: 0.72;
        transition: transform 0.15s ease;
        display: inline-block;
      }
      .site-nav-toggle[aria-expanded="true"] .site-nav-caret {
        transform: rotate(180deg);
      }
      .site-nav-menu {
        display: none;
      }
      .site-nav-popover {
        position: fixed;
        top: 0;
        left: 0;
        z-index: 2147483640;
        min-width: 112px;
        padding: 4px;
        border-radius: 8px;
        background: var(--card, var(--page-bg, #ffffff));
        border: 1px solid var(--border, #e5e7eb);
        box-shadow: var(--shadow, 0 8px 24px rgba(15, 23, 42, 0.16));
        display: none;
        flex-direction: column;
        gap: 2px;
        font-family: -apple-system, BlinkMacSystemFont, "SamsungOne", "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", Roboto, sans-serif;
      }
      .site-nav-popover.open {
        display: flex;
      }
      .site-nav-popover a {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 7px 10px;
        border-radius: 6px;
        text-decoration: none;
        color: var(--text, #111827);
        font-size: 12px;
        font-weight: 700;
        letter-spacing: -0.02em;
        line-height: 1.25;
        white-space: nowrap;
        transition: background-color 0.12s ease, color 0.12s ease;
      }
      .site-nav-popover a:hover {
        background: var(--chip-bg, #eef2f7);
      }
      .site-nav-popover a.active {
        background: var(--accent-soft, rgba(37, 99, 235, 0.12));
        color: var(--accent, #1d4ed8);
      }
      .site-nav-popover a.active::after {
        content: "✓";
        font-size: 11px;
        font-weight: 800;
      }
      [data-theme="dark"] .site-nav-toggle,
      html.dark .site-nav-toggle,
      body.dark .site-nav-toggle {
        background: var(--chip-bg, #161b22);
        border-color: var(--border, #30363d);
        color: var(--text, #e6edf3);
      }
      [data-theme="dark"] .site-nav-popover,
      html.dark .site-nav-popover,
      body.dark .site-nav-popover {
        background: var(--card, var(--page-bg, #161b22));
        border-color: var(--border, #30363d);
        box-shadow: var(--shadow, 0 10px 28px rgba(0, 0, 0, 0.55));
      }
      [data-theme="dark"] .site-nav-popover a,
      html.dark .site-nav-popover a,
      body.dark .site-nav-popover a {
        color: var(--text, #e6edf3);
      }
      [data-theme="dark"] .site-nav-popover a:hover,
      html.dark .site-nav-popover a:hover,
      body.dark .site-nav-popover a:hover {
        background: var(--chip-bg, #21262d);
      }
      [data-theme="dark"] .site-nav-popover a.active,
      html.dark .site-nav-popover a.active,
      body.dark .site-nav-popover a.active {
        background: var(--accent-soft, rgba(96, 165, 250, 0.18));
        color: var(--accent, #60a5fa);
      }
    `;
    document.head.appendChild(style);
  }

  function decodeSafe(str) {
    try { return decodeURIComponent(str); } catch { return str; }
  }

  function normalizePath(path) {
    let clean = decodeSafe(String(path || '').split('?')[0].split('#')[0]).trim();
    if (!clean.startsWith('/')) clean = '/' + clean;
    clean = clean.replace(/\/+/g, '/');

    if (clean === '/' || clean === '/index.html' || clean === '/index.htm') {
      return '/영어/english.html';
    }
    if (clean === '/widget' || clean.startsWith('/widget/')) {
      return '/경제/economy.html';
    }
    return clean
      .replace(/\/+$/, '')
      .replace(/-v\d+(?=\.html$)/i, '')
      .replace(/_updated(?=\.html$)/i, '')
      .toLowerCase();
  }

  function closeActive() {
    if (!activeDropdown) return;
    const { toggle, popover } = activeDropdown;
    toggle.setAttribute('aria-expanded', 'false');
    popover.classList.remove('open');
    activeDropdown = null;
  }

  function positionPopover(toggle, popover) {
    const rect = toggle.getBoundingClientRect();
    const margin = 8;
    const gap = 5;

    popover.style.visibility = 'hidden';
    popover.classList.add('open');
    const popRect = popover.getBoundingClientRect();

    let left = rect.left;
    if (left + popRect.width > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - popRect.width - margin);
    }
    left = Math.max(margin, left);

    let top = rect.bottom + gap;
    if (top + popRect.height > window.innerHeight - margin && rect.top - gap - popRect.height >= margin) {
      top = rect.top - gap - popRect.height;
    }

    popover.style.left = Math.round(left) + 'px';
    popover.style.top = Math.round(top) + 'px';
    popover.style.visibility = '';
  }

  function bindGlobalEvents() {
    if (globalEventsBound) return;
    globalEventsBound = true;

    document.addEventListener('click', (e) => {
      if (!activeDropdown) return;
      const { toggle, popover } = activeDropdown;
      if (toggle.contains(e.target) || popover.contains(e.target)) return;
      closeActive();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeActive();
    });

    window.addEventListener('resize', closeActive);
    window.addEventListener('scroll', closeActive, { passive: true });
  }

  function buildDropdown(slot, html) {
    slot.innerHTML = html;

    let nav = slot.querySelector('.site-nav');
    if (!nav) {
      slot.innerHTML = FALLBACK_NAV;
      nav = slot.querySelector('.site-nav');
    }

    // 구형 nav.html(단순 <a> 목록)이 캐시되어 있더라도 드롭다운으로 자동 변환
    let toggle = nav.querySelector('.site-nav-toggle');
    let menu = nav.querySelector('.site-nav-menu');
    if (!toggle || !menu) {
      const links = Array.from(nav.querySelectorAll('a[href]'));
      nav.classList.add('site-nav-dd');
      nav.innerHTML =
        '<button type="button" class="site-nav-toggle" aria-haspopup="menu" aria-expanded="false">' +
          '<span class="site-nav-label">메뉴</span>' +
          '<span class="site-nav-caret" aria-hidden="true">▾</span>' +
        '</button>' +
        '<div class="site-nav-menu" role="menu"></div>';
      toggle = nav.querySelector('.site-nav-toggle');
      menu = nav.querySelector('.site-nav-menu');
      links.forEach((a) => {
        a.setAttribute('role', 'menuitem');
        menu.appendChild(a);
      });
    } else {
      nav.classList.add('site-nav-dd');
    }

    // 기존 팝오버가 있으면 제거 후 body에 새로 부착 (상단바 overflow/backdrop-filter 잘림 방지)
    if (slot._navPopover && slot._navPopover.parentNode) {
      slot._navPopover.parentNode.removeChild(slot._navPopover);
    }

    const popover = document.createElement('div');
    popover.className = 'site-nav-popover';
    popover.setAttribute('role', 'menu');

    const cur = normalizePath(location.pathname);
    let activeLabel = '';

    Array.from(menu.querySelectorAll('a[href]')).forEach((origLink) => {
      const a = origLink.cloneNode(true);
      const target = normalizePath(a.getAttribute('href'));
      const isActive = target === cur;
      a.classList.toggle('active', isActive);
      if (isActive) {
        a.setAttribute('aria-current', 'page');
        activeLabel = a.textContent.trim();
      } else {
        a.removeAttribute('aria-current');
      }
      a.addEventListener('click', closeActive);
      popover.appendChild(a);
    });

    const labelEl = toggle.querySelector('.site-nav-label');
    if (labelEl) labelEl.textContent = activeLabel || '메뉴';

    document.body.appendChild(popover);
    slot._navPopover = popover;

    toggle.addEventListener('click', (e) => {
      e.stopPropagation();
      const isSameOpen = activeDropdown && activeDropdown.toggle === toggle;
      closeActive();
      if (!isSameOpen) {
        toggle.setAttribute('aria-expanded', 'true');
        positionPopover(toggle, popover);
        activeDropdown = { toggle, popover };
      }
    });
  }

  function mount(html) {
    injectStyles();
    bindGlobalEvents();
    document.querySelectorAll('[data-site-nav]').forEach((slot) => {
      buildDropdown(slot, html);
    });
  }

  async function initNav() {
    const slots = document.querySelectorAll('[data-site-nav]');
    if (!slots.length) return;
    const rawSrc = (slots[0].getAttribute('data-site-nav') || '/nav.html').trim();
    const src = rawSrc === 'nav.html' ? '/nav.html' : rawSrc;
    try {
      const res = await fetch(src, { cache: 'no-cache' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const html = (await res.text()).trim();
      if (!html) throw new Error('empty');
      mount(html);
    } catch {
      mount(FALLBACK_NAV);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initNav);
  } else {
    initNav();
  }
})();
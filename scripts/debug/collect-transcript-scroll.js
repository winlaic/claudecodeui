(() => {
  window.__cloudcliScrollTest?.stop();
  const pane = [...document.querySelectorAll('.chat-messages-pane')]
    .find(node => node.getBoundingClientRect().height > 0);
  if (!pane) throw new Error('请先打开有历史消息的 CloudCLI 对话。');
  const records = [];
  let rows = [];
  let anchor = null;
  let loading = null;
  let previousPaint = null;
  let remainingFrames = 0;
  let stopped = false;
  let frameId;
  const rect = node => {
    if (!node?.isConnected) return null;
    const box = node.getBoundingClientRect();
    const viewport = pane.getBoundingClientRect();
    return { top: box.top - viewport.top, left: box.left - viewport.left,
      width: box.width, height: box.height, bottom: box.bottom - viewport.top };
  };
  const refreshRows = () => { rows = [...pane.querySelectorAll('[data-message-ids]')]; };
  const visibleRow = () => {
    const viewport = pane.getBoundingClientRect();
    let low = 0; let high = rows.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (rows[mid].getBoundingClientRect().bottom <= viewport.top) low = mid + 1;
      else high = mid;
    }
    return rows.slice(low).find(row => row.dataset.rowMounted !== 'false'
      && row.getBoundingClientRect().top < viewport.bottom) ?? rows[low] ?? null;
  };
  const findLoading = () => {
    const content = pane.querySelector('.chat-content-width');
    return [...(content?.children ?? [])].find(node => !node.hasAttribute('data-message-ids')
      && node.querySelector('.animate-spin') && node.querySelector('p')) ?? null;
  };
  const sample = () => {
    const row = anchor ?? visibleRow();
    const viewport = pane.getBoundingClientRect();
    const block = row ? [...row.querySelectorAll('[data-transcript-block]')]
      .find(node => node.getBoundingClientRect().bottom > viewport.top) : null;
    const visual = window.visualViewport;
    return { timestamp: performance.now(), sessionPath: location.pathname,
      scrollTop: pane.scrollTop, scrollHeight: pane.scrollHeight,
      clientHeight: pane.clientHeight, clientWidth: pane.clientWidth,
      layoutViewport: { width: window.innerWidth, height: window.innerHeight },
      viewportTop: viewport.top, messageCount: rows.length,
      anchorIds: row?.getAttribute('data-message-ids'), anchorKey: row?.dataset.scrollKey,
      messageClass: row?.querySelector('.chat-message')?.className,
      anchor: rect(row), block: rect(block), loading: rect(loading),
      visualViewport: visual && { width: visual.width, height: visual.height,
        offsetTop: visual.offsetTop, offsetLeft: visual.offsetLeft, pageTop: visual.pageTop, scale: visual.scale } };
  };
  const record = (source, detail) => {
    records.push({ source, ...sample(), detail });
    if (records.length > 4000) records.shift();
  };
  const ownDescriptor = Object.getOwnPropertyDescriptor(pane, 'scrollTop');
  const nativeDescriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
  if (!nativeDescriptor?.get || !nativeDescriptor?.set) throw new Error('浏览器不提供预期的 scrollTop 属性。');
  refreshRows();
  previousPaint = sample();
  Object.defineProperty(pane, 'scrollTop', {
    configurable: true,
    get: () => nativeDescriptor.get.call(pane),
    set: target => {
      record('program-write-before', { target, stack: new Error().stack });
      nativeDescriptor.set.call(pane, target);
      record('program-write-after', { target });
    },
  });
  const mutation = new MutationObserver(() => {
    refreshRows();
    const next = findLoading();
    if (!loading && next) {
      anchor = rows.find(row => row.getAttribute('data-message-ids') === previousPaint?.anchorIds) ?? visibleRow();
      loading = next;
      record('loading-start', { previousPaint });
    } else if (loading && !next) {
      record('loading-end', { previousPaint });
      loading = null;
      remainingFrames = 30;
    } else loading = next;
  });
  mutation.observe(pane, { subtree: true, childList: true });
  const resize = new ResizeObserver(() => { if (loading || remainingFrames) record('resize'); });
  resize.observe(pane);
  if (pane.querySelector('.chat-content-width')) resize.observe(pane.querySelector('.chat-content-width'));
  const onScroll = () => record('native-scroll');
  const onScrollEnd = () => record('scrollend');
  const onTouchEnd = () => record('touchend');
  pane.addEventListener('scroll', onScroll);
  pane.addEventListener('scrollend', onScrollEnd);
  pane.addEventListener('touchend', onTouchEnd);
  const tick = () => {
    if (stopped || !pane.isConnected) return;
    if (loading || remainingFrames) record('paint-frame');
    previousPaint = sample();
    if (!loading && remainingFrames > 0 && --remainingFrames === 0) anchor = null;
    frameId = requestAnimationFrame(tick);
  };
  frameId = requestAnimationFrame(tick);
  window.__cloudcliScrollTest = {
    report: () => JSON.stringify({ userAgent: navigator.userAgent, devicePixelRatio: window.devicePixelRatio, screen: { width: screen.width, height: screen.height }, records }),
    stop: () => {
      stopped = true; cancelAnimationFrame(frameId); mutation.disconnect(); resize.disconnect();
      pane.removeEventListener('scroll', onScroll); pane.removeEventListener('scrollend', onScrollEnd);
      pane.removeEventListener('touchend', onTouchEnd);
      if (ownDescriptor) Object.defineProperty(pane, 'scrollTop', ownDescriptor);
      else delete pane.scrollTop;
      console.info(`CloudCLI 滚动采集结束，共 ${records.length} 条记录。`);
    },
  };
  console.info('CloudCLI 滚动采集已开始。复现后执行 copy(__cloudcliScrollTest.report())，然后执行 __cloudcliScrollTest.stop()。');
})();

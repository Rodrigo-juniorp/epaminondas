(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const report = {};
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];
  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
  };
  const overflow = () => ({
    docX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    bodyX: document.body.scrollWidth - document.body.clientWidth,
  });

  report.viewport = { w: innerWidth, h: innerHeight };
  report.home = {
    sidebar: rect($(".sidebar")),
    topbar: rect($(".topbar")),
    hero: rect($(".hero")),
    composer: rect($(".composer")),
    overflow: overflow(),
    modelLabel: $(".model-trigger .model-name")?.textContent,
    providerChips: $$(".provider-strip .provider-chip").length,
  };

  // 0) A marca precisa ser a imagem, carregada e cobrindo o quadrado.
  const brandImg = $(".sidebar .brand-mark img");
  const heroImg = $(".hero .hero-mark img");
  const imgInfo = (img, el) => {
    if (!img) return null;
    const box = el.getBoundingClientRect();
    const pic = img.getBoundingClientRect();
    return {
      src: img.getAttribute("src"),
      loaded: img.complete && img.naturalWidth > 0,
      natural: `${img.naturalWidth}x${img.naturalHeight}`,
      cobre: Math.abs(pic.width - box.width) < 1.5 && Math.abs(pic.height - box.height) < 1.5,
      radius: getComputedStyle(el).borderRadius,
      box: rect(el),
    };
  };
  report.brand = {
    sidebar: imgInfo(brandImg, $(".sidebar .brand-mark")),
    hero: imgInfo(heroImg, $(".hero .hero-mark")),
  };
  report.brokenImages = $$("img").filter((i) => !(i.complete && i.naturalWidth > 0)).length;

  // 1) Abre as configurações pelo botão da barra superior.
  const gear = $('.topbar-actions button[title^="Configurações"]');
  report.gearFound = !!gear;
  gear?.click();
  await sleep(400);
  report.settings = {
    open: !!$(".modal"),
    cards: $$(".provider-card").length,
    keyInputs: $$(".key-row input").length,
    overflow: overflow(),
    rect: rect($(".modal")),
  };

  // 2) Fecha com Escape.
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await sleep(350);
  report.settingsClosed = !$(".modal");

  // 3) Alterna para a visão de comparação.
  const compareBtn = $$(".view-switch button").find((b) => b.textContent?.includes("Comparar"));
  compareBtn?.click();
  await sleep(600);
  report.compare = {
    root: !!$(".compare"),
    lanes: $$(".lane").length,
    publishers: $$(".lane .model-trigger").length,
    idleMarks: $$(".lane-idle-mark img").filter((i) => i.complete && i.naturalWidth > 0).length,
    overflow: overflow(),
  };

  // 4) Abre o seletor de modelo da primeira coluna.
  $(".lane .model-trigger")?.click();
  await sleep(1800);
  const popRect = $(".picker-pop")?.getBoundingClientRect();
  report.picker = {
    open: !!$(".picker-pop"),
    providers: $$(".picker-provider").length,
    items: $$(".picker-item").length,
    rect: rect($(".picker-pop")),
    fitsViewport: popRect
      ? popRect.left >= 0 && popRect.right <= innerWidth + 1 && popRect.top >= 0 && popRect.bottom <= innerHeight + 1
      : false,
  };
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await sleep(250);
  report.pickerClosed = !$(".picker-pop");

  // 5) Volta ao chat e verifica o seletor no composer.
  $$(".view-switch button").find((b) => b.textContent?.trim() === "Chat")?.click();
  await sleep(400);
  $(".composer .model-trigger")?.click();
  await sleep(1500);
  report.chatPicker = {
    open: !!$(".picker-pop"),
    items: $$(".picker-item").length,
    fitsViewport: (() => {
      const r = $(".picker-pop")?.getBoundingClientRect();
      if (!r) return false;
      return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
    })(),
  };

  return JSON.stringify(report);
})();

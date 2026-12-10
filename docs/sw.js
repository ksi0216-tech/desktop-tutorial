// 앱 화면 파일을 캐시해 두어 인터넷이 약한 곳에서도 열리도록 합니다.
const CACHE = 'simbang-note-v11';
const SHELL = ['./', './index.html', './styles.css', './app.js', './db.js', './summarize.js', './local-summary.js', './ai-paste.js', './card-hwpx.js', './card/manifest.json', './card/section-head.xml', './card/page-first.xml', './card/page-rest.xml', './card/section-tail.xml', './card/parts/mimetype', './card/parts/version.xml', './card/parts/BinData__image1.jpg', './card/parts/BinData__image2.jpg', './card/parts/Contents__header.xml', './card/parts/Preview__PrvText.txt', './card/parts/settings.xml', './card/parts/Preview__PrvImage.png', './card/parts/META-INF__container.rdf', './card/parts/Contents__content.hpf', './card/parts/META-INF__container.xml', './card/parts/META-INF__manifest.xml', './manifest.webmanifest', './icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // API 호출 등은 캐시하지 않음
  // 네트워크 우선, 실패하면 캐시 사용 (업데이트가 바로 반영되도록)
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});

(() => {
  'use strict';

  const region = document.querySelector('.recent-galleries');
  const galleryImages = Array.from(region.querySelectorAll('[data-gallery-preloads]'), gallery =>
    JSON.parse(gallery.dataset.galleryPreloads)
  );

  function visibleBanners() {
    const bounds = region.getBoundingClientRect();
    const top = Math.max(bounds.top, 0);
    const bottom = Math.min(bounds.bottom, window.innerHeight);
    const left = Math.max(bounds.left, 0);
    const right = Math.min(bounds.right, window.innerWidth);
    if (top >= bottom || left >= right) return [];

    return Array.from(region.querySelectorAll('.recent-gallery img')).filter(image => {
      const rect = image.getBoundingClientRect();
      return rect.bottom > top && rect.top < bottom && rect.right > left && rect.left < right;
    });
  }

  function waitForImage(image) {
    if (image.complete) return Promise.resolve(Boolean(image.naturalWidth));
    return new Promise(resolve => {
      const timer = setTimeout(finish, GalleryResolution.imageTimeout);
      function finish() {
        clearTimeout(timer);
        image.removeEventListener('load', finish);
        image.removeEventListener('error', finish);
        resolve(Boolean(image.naturalWidth));
      }
      image.addEventListener('load', finish);
      image.addEventListener('error', finish);
    });
  }

  async function preloadGalleryImages() {
    await Promise.all(visibleBanners().map(waitForImage));
    const resolution = GalleryResolution.current();
    const queue = new Map();
    const maxImages = Math.max(0, ...galleryImages.map(images => images.length));
    for (let index = 0; index < maxImages; index++) {
      for (const images of galleryImages) {
        const files = images[index];
        if (!files) continue;
        const source = GalleryResolution.select(files, resolution);
        if (source.url) queue.set(source.url, source.candidates);
      }
    }

    for (const candidates of queue.values()) {
      const image = new Image();
      image.fetchPriority = 'low';
      for (const { url } of candidates) {
        image.src = url;
        if (await waitForImage(image)) break;
      }
    }
  }

  void preloadGalleryImages();
})();

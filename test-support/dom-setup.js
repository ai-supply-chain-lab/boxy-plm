// Small stand-ins for browser features jsdom does not have, so whole screens can be rendered in tests.
if (!window.matchMedia)
  window.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
if (!window.ResizeObserver)
  window.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
if (!window.IntersectionObserver)
  window.IntersectionObserver = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
window.scrollTo = () => {};
Element.prototype.scrollIntoView = function () {};
if (!HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.show = function () { this.setAttribute("open", ""); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute("open"); };
}
// axe asks for a canvas to measure some icons; there is none in jsdom, and the answer "none" is fine.
HTMLCanvasElement.prototype.getContext = () => null;

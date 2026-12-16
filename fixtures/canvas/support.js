// A stand-in for the canvas host's support.js, which is not part of a design's files. It only proves that a board
// loads its runtime: it marks the document and shows the board's <x-dc> content. The real runtime is supplied
// with --runtime.
document.documentElement.setAttribute("data-canvas-runtime", "fixture");

// Файлы приложения пишут в window.* — на сервере (Node) это globalThis
if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;

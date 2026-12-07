// node-adodb es una dependencia optional de Windows (ver optionalDependencies en package.json):
// no existe en los builds Linux/Docker. Se declara el módulo aquí para que tsc pueda
// compilar la importación dinámica de access.adapter.ts en cualquier plataforma.
// En runtime solo se importa cuando process.platform === 'win32'.
declare module 'node-adodb';

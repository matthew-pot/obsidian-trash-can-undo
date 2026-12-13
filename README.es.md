[English](README.md) | [日本語](README.ja.md) | [简体中文](README.zh.md) | [한국어](README.ko.md) | **Español** | [Português (Brasil)](README.pt-BR.md)

# Trash Can Undo

> Estado: 0.2.0. Consulta los cambios en [CHANGELOG.md](CHANGELOG.md) (en inglés).

## Qué hace

- Guarda una copia de cada archivo o carpeta justo antes de que se elimine, ya sea desde el explorador de archivos, un comando, la CLI u otro plugin.
- **Ctrl/Cmd+Z** restaura la última eliminación cuando no hay nada más que deshacer, por ejemplo justo después de eliminar en el explorador de archivos. Los archivos eliminados juntos (varios seleccionados a la vez) vuelven juntos. Vuelve a presionarlo para restaurar la eliminación anterior.
- En Mac, **Edit › Undo** en la barra de menús hace lo mismo.
- Dentro de una nota, Ctrl/Cmd+Z restaura la eliminación solo si no has editado esa nota desde entonces; si la editaste, deshace tu edición como siempre. Los campos de texto (por ejemplo, al cambiar un nombre) y los cuadros de diálogo no se ven afectados.
- Después de eliminar aparece un aviso con un botón **Deshacer**.
- **El texto eliminado de una nota** también se guarda si tiene al menos 30 caracteres. Al restaurarlo desde la papelera vuelve a su lugar, que se encuentra por el texto de alrededor, incluso cuando ya no queda el historial de deshacer de la nota (tras cerrarla o reiniciar). Si no se encuentra ese lugar, se añade al final de la nota. Ctrl/Cmd+Z en la nota sigue deshaciendo tus ediciones como siempre, y el texto que vuelve (al deshacer o pegar) sale solo de la papelera.
- La **papelera** abajo a la derecha muestra cuántos elementos se guardan. Haz clic en ella para verlos, filtrarlos, restaurarlos uno por uno o todos a la vez, o eliminarlos para siempre.
- Los archivos vuelven a su lugar con sus fechas de creación y modificación. Si ahora hay algo con el mismo nombre, el archivo restaurado se llama, por ejemplo, `Note 1.md`. Las carpetas vuelven con todo su contenido. Los archivos que estaban abiertos en una pestaña se vuelven a abrir.
- Funciona sin importar la opción de *Archivos eliminados* en *Configuración › Archivos y enlaces*, incluso *Eliminar permanentemente*.
- Comandos: *Restaurar los últimos archivos eliminados* y *Abrir la papelera*.
- La interfaz y la configuración están disponibles en 15 idiomas, según el idioma configurado en Obsidian.

## Configuración

| Opción | Valor predeterminado |
|---|---|
| Deshacer eliminaciones con Ctrl/Cmd+Z | Activado |
| También en el editor | Activado |
| Límite de tiempo para Ctrl/Cmd+Z | 10 minutos (las eliminaciones anteriores se restauran desde la papelera) |
| Mostrar un aviso al eliminar | Activado |
| Volver a abrir los archivos restaurados | Activado |
| Guardar el texto eliminado de las notas | Activado |
| Texto más corto que se guarda | 30 caracteres (sin contar espacios ni saltos de línea) |
| Papelera en la barra de estado / cinta | Barra de estado en escritorio, cinta en móviles |
| Conservar durante | 30 días |
| Eliminación más grande que se conserva | 100 MB |
| Tamaño total | 1000 MB |

## Cómo funciona y limitaciones

- Las copias se guardan en `<carpeta de configuración>/plugins/trash-can-undo/stash/`, solo en este dispositivo. No forman parte de tus notas y no se sincronizan.
- La eliminación propia de Obsidian se sigue haciendo como siempre, así que un archivo restaurado también puede seguir en la papelera del sistema o en la carpeta `.trash` de la bóveda.
- Los cambios o eliminaciones hechos fuera de Obsidian (Finder, sincronización desde otro dispositivo) no se detectan.
- Las eliminaciones más grandes que *Eliminación más grande que se conserva* no se guardan; un aviso lo indica.
- El texto eliminado de las notas se detecta al guardar la nota, así que también incluye cambios de otros plugins y de Obsidian Sync. Solo se vigilan las notas Markdown. El texto que cortas y pegas en otra nota se queda en la papelera hasta que caduca.

## Instalación (manual)

Copia `main.js`, `manifest.json` y `styles.css` en `<bóveda>/.obsidian/plugins/trash-can-undo/` y luego activa **Trash Can Undo** en *Configuración › Plugins de la comunidad*.

## Desarrollo

```sh
npm install
npm run dev     # watch build
npm test        # unit tests
npm run lint && npm run lint:rules && npm run typecheck
```

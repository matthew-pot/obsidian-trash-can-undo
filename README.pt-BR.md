[English](README.md) | [日本語](README.ja.md) | [简体中文](README.zh.md) | [한국어](README.ko.md) | [Español](README.es.md) | **Português (Brasil)**

# Trash Can Undo

> Status: 0.2.0. Veja as mudanças em [CHANGELOG.md](CHANGELOG.md) (em inglês).

## O que faz

- Guarda uma cópia de cada arquivo ou pasta logo antes de ser excluído, seja pelo explorador de arquivos, por um comando, pela CLI ou por outro plugin.
- **Ctrl/Cmd+Z** restaura a última exclusão quando não há mais nada para desfazer, por exemplo logo depois de excluir no explorador de arquivos. Arquivos excluídos juntos (vários selecionados de uma vez) voltam juntos. Pressione de novo para restaurar a exclusão anterior.
- No Mac, **Edit › Undo** na barra de menus faz o mesmo.
- Dentro de uma nota, Ctrl/Cmd+Z restaura a exclusão só se você não editou a nota desde então; caso contrário, desfaz a sua edição como de costume. Campos de texto (como ao renomear) e caixas de diálogo não são afetados.
- Depois de excluir, aparece um aviso com um botão **Desfazer**.
- **O texto excluído de uma nota** também é guardado quando tem pelo menos 30 caracteres. Ao restaurá-lo pela lixeira, ele volta para onde estava, encontrado pelo texto ao redor, mesmo depois que o histórico de desfazer da nota se perdeu (ao fechar a nota ou reiniciar). Se esse lugar não for encontrado, ele é adicionado ao final da nota. Ctrl/Cmd+Z na nota continua desfazendo suas edições como de costume, e o texto que volta (ao desfazer ou colar) sai sozinho da lixeira.
- A **lixeira** no canto inferior direito mostra quantos itens estão guardados. Clique nela para vê-los, filtrá-los, restaurá-los um a um ou todos de uma vez, ou excluí-los para sempre.
- Os arquivos voltam para onde estavam, com as datas de criação e modificação. Se agora houver algo com o mesmo nome, o arquivo restaurado recebe um nome como `Note 1.md`. As pastas voltam com todo o conteúdo. Arquivos que estavam abertos em uma aba são reabertos.
- Funciona qualquer que seja a opção de *Arquivos excluídos* em *Configurações › Arquivos e links*, até mesmo *Excluir permanentemente*.
- Comandos: *Restaurar os últimos arquivos excluídos* e *Abrir a lixeira*.
- A interface e as configurações estão disponíveis em 15 idiomas, seguindo o idioma definido no Obsidian.

## Configurações

| Configuração | Padrão |
|---|---|
| Desfazer exclusões com Ctrl/Cmd+Z | Ativado |
| Também no editor | Ativado |
| Limite de tempo para Ctrl/Cmd+Z | 10 minutos (exclusões mais antigas são restauradas pela lixeira) |
| Mostrar um aviso ao excluir | Ativado |
| Reabrir arquivos restaurados | Ativado |
| Guardar o texto excluído das notas | Ativado |
| Menor texto a guardar | 30 caracteres (espaços e quebras de linha não contam) |
| Lixeira na barra de status / faixa lateral | Barra de status no computador, faixa lateral no celular |
| Manter por | 30 dias |
| Maior exclusão guardada | 100 MB |
| Tamanho total | 1000 MB |

## Como funciona e limitações

- As cópias ficam em `<pasta de configuração>/plugins/trash-can-undo/stash/`, somente neste dispositivo. Elas não fazem parte das suas notas e não são sincronizadas.
- A exclusão do próprio Obsidian continua acontecendo normalmente, então um arquivo restaurado também pode continuar na lixeira do sistema ou na pasta `.trash` do cofre.
- Mudanças ou exclusões feitas fora do Obsidian (Finder, sincronização a partir de outro dispositivo) não são detectadas.
- Exclusões maiores que *Maior exclusão guardada* não são guardadas; um aviso informa isso.
- O texto excluído das notas é detectado quando a nota é salva, então inclui também mudanças feitas por outros plugins e pelo Obsidian Sync. Só notas Markdown são observadas. Texto recortado e colado em outra nota fica na lixeira até expirar.

## Instalação (manual)

Copie `main.js`, `manifest.json` e `styles.css` para `<cofre>/.obsidian/plugins/trash-can-undo/` e depois ative **Trash Can Undo** em *Configurações › Plugins da comunidade*.

## Desenvolvimento

```sh
npm install
npm run dev     # watch build
npm test        # unit tests
npm run lint && npm run lint:rules && npm run typecheck
```

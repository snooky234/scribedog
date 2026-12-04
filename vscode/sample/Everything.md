# Everything

A test note with the constructs a Markdown round trip typically trips over. Text with **bold**, *italic*, ~~strikethrough~~, `code`, ==highlighted== and ++underlined++.

An [external link](https://example.com) and a link to [another note](Second%20note.md).

## Lists

- First item
- Second item
  - Indented
  - One more
- Third item

1. One
2. Two
3. Three

- [ ] Open task
- [x] Done task

## Table

| Column A | Column B | Column C |
| --- | --- | --- |
| a1 | b1 | c1 |
| a2 | **b2** | c2 |

## Code

```ts
function hello(name: string): string {
  return `Hello ${name}`;
}
```

## Callout

> [!NOTE]
> A note as a callout.

> A plain quote.

## Collapsible

<details>
<summary>Show more</summary>

Hidden content with **formatting**.

</details>

## Images

![Example image](images/example.png)

![Image with a space in its name](images/my%20image.png)

## Diagram

```mermaid
graph LR
  A[File] --> B[ScribeDog]
  B --> C[File]
```

---

Line with a soft break
second line.

import type { CommandProps } from "@tiptap/core";
import { BulletList as BaseBulletList, OrderedList as BaseOrderedList } from "@tiptap/extension-list";

import { sectionToListItem } from "./details";

// The stock lists, with one addition to their toggle commands: the caret in
// the title of an expandable section turns the whole section into a
// collapsible item of that list (details.ts), instead of making a list inside
// the title. The toolbar buttons and the shortcuts all go through these
// commands, so they all behave alike. Inside the section's content, and
// everywhere else, the stock toggle runs unchanged; toggling a collapsible
// item off again is the stock lift, which leaves the section on its own.

type ToggleCommand = () => (props: CommandProps) => boolean;

export const BulletList = BaseBulletList.extend({
  addCommands() {
    const parent = this.parent?.() as { toggleBulletList: ToggleCommand } | undefined;

    return {
      ...parent,
      toggleBulletList: () => (props) =>
        sectionToListItem(props, "bulletList") || (parent?.toggleBulletList()(props) ?? false)
    };
  }
});

export const OrderedList = BaseOrderedList.extend({
  addCommands() {
    const parent = this.parent?.() as { toggleOrderedList: ToggleCommand } | undefined;

    return {
      ...parent,
      toggleOrderedList: () => (props) =>
        sectionToListItem(props, "orderedList") || (parent?.toggleOrderedList()(props) ?? false)
    };
  }
});

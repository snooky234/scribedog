import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

// How close to the end counts as "at the end" again when scrolling back down.
const BOTTOM_TOLERANCE_PX = 24;

function distanceToBottom(node: HTMLElement): number {
  return node.scrollHeight - node.clientHeight - node.scrollTop;
}

interface StickToBottomOptions {
  // Identifies what is being shown; another value starts at its end again.
  resetKey: unknown;
  // Everything whose change can make the content grow.
  contentKeys: readonly unknown[];
}

/**
 * Keeps a scroll container at its end while its content grows, until the user
 * scrolls up. Scrolling back down to the end, or `scrollToBottom`, resumes it.
 */
export function useStickToBottom(
  ref: RefObject<HTMLElement | null>,
  { resetKey, contentKeys }: StickToBottomOptions
) {
  const [isFollowing, setIsFollowing] = useState(true);
  // The ref is what decides: between a wheel event and the next render another
  // token may already have arrived.
  const followingRef = useRef(true);
  const lastTopRef = useRef(0);

  const setFollowing = useCallback((following: boolean) => {
    followingRef.current = following;
    setIsFollowing(following);
  }, []);

  const jumpToEnd = useCallback(() => {
    const node = ref.current;
    if (node) {
      node.scrollTop = node.scrollHeight;
      lastTopRef.current = node.scrollTop;
    }
  }, [ref]);

  const scrollToBottom = useCallback(() => {
    setFollowing(true);
    jumpToEnd();
  }, [jumpToEnd, setFollowing]);

  useEffect(() => {
    const node = ref.current;
    if (!node) {
      return;
    }

    // The wheel is read directly and not only through the scroll it causes:
    // that scroll is animated, and a token arriving in its first frames would
    // pull the view back down before it got anywhere.
    const handleWheel = (event: WheelEvent) => {
      if (event.deltaY < 0 && !event.ctrlKey && node.scrollTop > 0) {
        setFollowing(false);
      }
    };

    // Covers the scrollbar, touch and the keyboard.
    const handleScroll = () => {
      const top = node.scrollTop;
      const distance = distanceToBottom(node);
      const movedUp = top < lastTopRef.current;
      const movedDown = top > lastTopRef.current;
      lastTopRef.current = top;

      // Content that got shorter also lowers scrollTop, but leaves the view at
      // the end; only a real step away from it counts as the user's.
      if (movedUp && distance > 1) {
        setFollowing(false);
      } else if (movedDown && distance <= BOTTOM_TOLERANCE_PX) {
        setFollowing(true);
      }
    };

    node.addEventListener("wheel", handleWheel, { passive: true });
    node.addEventListener("scroll", handleScroll, { passive: true });

    return () => {
      node.removeEventListener("wheel", handleWheel);
      node.removeEventListener("scroll", handleScroll);
    };
  }, [ref, setFollowing]);

  useLayoutEffect(() => {
    scrollToBottom();
  }, [resetKey, scrollToBottom]);

  useLayoutEffect(() => {
    const node = ref.current;
    if (followingRef.current) {
      jumpToEnd();
    } else if (node && distanceToBottom(node) <= 1) {
      // The content shrank until its end came into view: nothing is left to
      // scroll down to, so the button must not stay behind.
      setFollowing(true);
    }
  }, contentKeys);

  return { isFollowing, scrollToBottom };
}

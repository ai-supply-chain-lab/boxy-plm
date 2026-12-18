import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, ChevronDown, ChevronUp, Compass, X } from "lucide-react";
import { useStore } from "../lib/store.jsx";
import { go } from "./ui.jsx";
import { persona, readStory, storyProgress, writeStory } from "../lib/story.js";
import "./story.css";

const EVENT = "boxy-story";

/** Story settings shared by the invitation and the bar, kept in this browser. */
export function useStory() {
  const [v, set] = useState(readStory);
  useEffect(() => {
    const on = () => set(readStory());
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  const save = (patch) => {
    writeStory({ ...readStory(), ...patch });
    window.dispatchEvent(new Event(EVENT));
  };
  return [v, save];
}

const roleLabel = (u) => (u.role === "Approver" ? u.approvalRole : u.role);

/** Shown on Overview until the reader starts or hides it. */
export function StoryInvite() {
  const { s } = useStore();
  const [story, save] = useStory();
  const p = useMemo(() => storyProgress(s, story.seen), [s, story.seen]);
  if (story.on || story.hidden) return null;
  const started = p.index > 0 && !p.complete;
  return (
    <section className="story-invite" aria-label="Guided story">
      <button
        className="go"
        title="Follow an end-of-life part through redesign, approval and purchasing."
        onClick={() =>
          // not begun yet: show the first step again even if it was seen before
          save({ on: true, min: false, seen: p.index <= 1 ? {} : story.seen })
        }
      >
        <Compass size={16} aria-hidden="true" />
        {started ? "Continue the story" : p.complete ? "Review the story" : "Start the 5-minute story"}
        <ArrowRight size={16} />
      </button>
      <button
        className="ghost"
        aria-label="Hide the story invitation"
        title="Hide. You can start it later from the Training hub."
        onClick={() => save({ hidden: true })}
      >
        <X size={16} />
      </button>
    </section>
  );
}

/** A button for the Training hub, so the story is never lost once hidden. */
export function StoryStart() {
  const [story, save] = useStory();
  return (
    <button
      className="ghost on-dark"
      onClick={() => {
        save({ on: true, min: false, hidden: false });
        go("desk");
      }}
    >
      {story.on ? "Story is running" : "Play the 5-minute story"}
    </button>
  );
}

/** The bar that follows the reader from page to page. */
export function StoryBar({ h }) {
  const { s, user, run, reset } = useStore();
  const [story, save] = useStory();
  const p = useMemo(() => storyProgress(s, story.seen), [s, story.seen]);

  useEffect(() => {
    document.body.classList.toggle("story-on", !!story.on && !story.min);
    return () => document.body.classList.remove("story-on");
  }, [story.on, story.min]);

  if (!story.on) return null;
  const total = p.steps.length;

  if (story.min)
    return (
      <button
        className="story-pill"
        onClick={() => save({ min: false })}
        aria-label="Show the guided story"
      >
        <Compass size={16} />
        Story · {p.complete ? "done" : `step ${p.index + 1} of ${total}`}
        <ChevronUp size={16} />
      </button>
    );

  const controls = (
    <span className="story-tools">
      <button
        className="ghost"
        onClick={() => save({ min: true })}
        aria-label="Minimise the story"
        title="Minimise"
      >
        <ChevronDown size={16} />
      </button>
      <button
        className="ghost"
        onClick={() => save({ on: false })}
        aria-label="Leave the story"
        title="Leave the story. Your progress is kept."
      >
        <X size={16} />
      </button>
    </span>
  );

  if (p.complete)
    return (
      <aside className="story-bar done" role="region" aria-label="Guided story">
        <div className="story-head">
          <span className="story-count">
            <Check size={16} /> Story complete
          </span>
          {controls}
        </div>
        <b className="story-title">One change, followed all the way through</b>
        <p>
          You swapped an end-of-life part, saw the money before anyone signed,
          released it with three approvals and watched the buying plan and the
          ERP handoff follow. Everything else in Boxy supports that thread.
        </p>
        <div className="story-actions">
          {!window.team && (
            <button
              onClick={() => {
                save({ seen: {} });
                reset();
              }}
            >
              Reset demo data and play again
            </button>
          )}
          <button className="go" onClick={() => save({ on: false })}>
            Close
          </button>
        </div>
      </aside>
    );

  const step = p.step;
  const actor = persona(s, step.who);
  const mustSwitch = !!actor && actor.id !== user.id;
  const here = h === step.go.to && !mustSwitch;
  const takeMe = () => {
    if (mustSwitch && !window.team)
      run("setUser", { userId: actor.id }, `Now acting as ${actor.name}.`);
    if (step.go.rev) sessionStorage.setItem("plm-view-rev", step.go.rev);
    if (step.go.tab) sessionStorage.setItem("plm-item-tab", step.go.tab);
    go(step.go.to);
  };

  return (
    <aside className="story-bar" role="region" aria-label="Guided story">
      <div className="story-head">
        <span className="story-count">
          <Compass size={16} /> Story · step {p.index + 1} of {total}
        </span>
        <span className="story-dots" aria-hidden="true">
          {p.steps.map((x, i) => (
            <i key={x.id} className={x.done ? "done" : i === p.index ? "now" : ""} />
          ))}
        </span>
        {controls}
      </div>
      <b className="story-title">{step.title}</b>
      <p>{step.todo}</p>
      <p className="story-why">
        <b>Why it matters:</b> {step.why}
      </p>
      <div className="story-actions">
        {actor && (
          <span className="story-who">
            {window.team && mustSwitch
              ? `Needs ${actor.name} (${roleLabel(actor)})`
              : mustSwitch
                ? `Done by ${actor.name}, ${roleLabel(actor)}`
                : `You are ${actor.name}, ${roleLabel(actor)}`}
          </span>
        )}
        {!here && (
          <button className={step.manual ? "" : "go"} onClick={takeMe}>
            {mustSwitch && !window.team
              ? `${h === step.go.to ? "Continue" : step.go.label} as ${actor.name.split(" ")[0]}`
              : step.go.label}
            <ArrowRight size={16} />
          </button>
        )}
        {step.manual && (
          <button
            className="go"
            onClick={() => save({ seen: { ...story.seen, [step.id]: true } })}
          >
            {p.index === total - 1 ? "Finish" : "Next"}
            <ArrowRight size={16} />
          </button>
        )}
        {!step.manual && here && (
          <span className="story-wait">Moves on by itself when this is done.</span>
        )}
      </div>
    </aside>
  );
}

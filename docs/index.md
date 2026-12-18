---
layout: home
title: An AI software team in your workspace
description: Set an objective and success criteria, check the brief and choose Run. Saivage agents implement, test and review work in your workspace.
hero:
  image:
    light: /brand/saivage-original.svg
    dark: /brand/saivage-dark-golden-blond.svg
    alt: Saivage
  name: Saivage
  text: An AI software team in your workspace
  tagline: >-
    Set the objective and success criteria. Check the brief, then choose Run.
    Inspect the work and step in when needed.
  actions:
    - theme: brand
      text: Try a first project
      link: /guides/getting-started
    - theme: alt
      text: How it works
      link: /overview
---

**First project:** [Build a Node greeting program and tests](guides/getting-started.md)
in a disposable workspace. [Before you begin](guides/getting-started.md#before-you-begin),
provide external isolation. Neither a copy nor loopback is a sandbox. Agents can
edit files, run commands even as root and use Git. Provider calls can cost money.

## Choose a path

- **Choose a workflow**

  [Compare profiles before fresh `init`](guides/configuration.md#choose-a-fresh-profile).
  The default is `classic-typed`. In [Lean](spec/system-specification.md#lean-design-and-delivery),
  a Manager dispatches work between separate design and acceptance reviews.
  [Wire the models](guides/configuration.md#wire-provider-routes-and-summary)
  or [change existing inputs while stopped](guides/configuration.md#change-stopped-inputs-deliberately),
  not by repeating `init`.

- **Follow a result**

  [Take the work tour](guides/operating.md#start-with-the-work-and-outcome)
  to compare the outcome with the brief. If you need to intervene, use the
  [runbook](runbook/index.md) to [choose the safe next task](runbook/index.md#choose-the-safe-next-task).

- **Change Saivage**

  [Start in a development checkout](guides/development.md),
  [find the component owner](architecture/index.md) and
  [choose checks for the change](validation.md#select-a-profile).

- **Find an exact fact**

  [Browse the reference](reference/index.md) or go straight to
  [configuration fields](reference/configuration.md), the
  [specification map](spec/index.md) or the
  [question-to-owner map](reference/agent-navigation.md).

## What to expect

In the [team overview](overview.md), follow the accepted brief into child work.
The Planner (Manager in `lean`) delegates and sequences that work.
Executors investigate, implement and test. Review can send work back for
correction. The profile determines who accepts delivery; you need not approve
each step of the [work and review loop](overview.md#execution-and-review).

Compare the files and test evidence with your success criteria. A justified
decision to change nothing can be useful. Work can also fail, stall or remain
blocked. DONE means configured acceptance, not independent proof of correctness
or automatic deployment. Less routine supervision is a goal, not a measured promise.

Records, selected conversations, execution observations and provider evidence
are not a complete change log or proof of what a model perceived. Persistence
is loss-tolerant. See [how to interpret retained evidence](runbook/evidence.md).

### Further reading

- **Requirements:** [System behavior](spec/system-specification.md),
  [operator needs](spec/operator-ui-needs.md) and [exact UI contracts](spec/operator-ui-contracts.md).
- **Implementation and checks:** [System architecture](architecture/system-architecture.md)
  and [validation](validation.md).
- **Tasks:** [Configuration guide](guides/configuration.md), [operating guide](guides/operating.md)
  and [runbook procedures](runbook/index.md).
- **Project resources:** [Logos and badges](brand.md) and
  [repository policy](https://github.com/salva/saivage-v3/blob/master/AGENTS.md).

Editing these pages does not load them into runtime agents or authorize an operation.

# What is Saivage?

Saivage is a team of AI agents that can plan, implement and test changes in
your workspace. You set the goal and decide whether the result meets it.

Imagine asking for a Node program that prints `Hello, world!` by default
and `Hello, Ada!` when you give it the name Ada. Both commands must exit
successfully and print exactly one line. The team delivers a program and
passing tests. Would you accept them?

## From objective to cards and workflows

First, the **Analyst** can save your request as `brief.md` on `project`,
the root **card**. A card is a unit of work. Its records keep the assignment
and the team's account of what happened, separate from ordinary files such
as `greet.mjs`.

Check the latest **accepted** version of the brief. If the chat mentions
Ada but only a draft includes her, the accepted assignment is still missing
one of your checks. Settle that before requesting a **Run**, the point at
which you ask the team to work autonomously. Starting the server alone
doesn't start a Run.

## Execution and review

Here's one way the default team could handle the greeting. The **Planner**
creates a child card for the program and its tests and starts it when the
requirements are clear. You don't have to dispatch each step.

The child's **workflow** says who acts and which step follows each result.
An **Executor** might write `greet.test.mjs`, implement `greet.mjs`, run
the tests and report success in `status.md`. The child finishes.

Now suppose the **Reviewer** checks delivery for the project and finds that
the tests compare only the first line. The program also prints a debugging
message. Both tests really did pass, but the result violates the brief.

The Planner can reopen the child for correction. The Executor removes the
extra line, checks the entire output and both exit codes, and runs the tests
again. The earlier pass says nothing about these new files.

In the default project workflow, approved review returns to the Planner.
The Planner assesses the **whole assignment**, including any remaining
work. Neither a finished child nor an approved review decides that alone.
There's no prescribed tree or Reviewer on every leaf. Other
[workflows](guides/configuration.md#choose-a-fresh-profile) can assign the
[completion decision](spec/system-specification.md#shipped-project-completion-and-profile-graphs)
differently.

## Understand the outcome

Start at `project` in **Cockpit**. DONE means the workflow accepted the
project. It doesn't prove correctness or automatically publish or deploy
anything. Compare the accepted status and review with the brief, then open
the two files. Does the test now reject *any* extra output? Does it actually
run the Ada case? Find a completed passing command on those files in the
Executor's **Conversations**.

If both exact outputs and exits are covered, the fresh run passed and the
finding is resolved, you have evidence for accepting this result. If the
test still skips Ada, a required test is missing. If all you see is a command
launch, the result is unknown. [Retained evidence](runbook/evidence.md)
isn't a complete change log or proof of what a model saw.

## Observe and steer

Work can stall or fail. If the team needs a decision, such as whether to
support more than one name, [supply the missing context](guides/operating.md#supply-context-and-steer-while-running).
If work must end, [choose the right control](runbook/runtime-control.md#choose-the-control):
Pause gates provider calls, not every command. Project Stop leaves the
server and Analyst available. Further chat can still cost money.

[Try the greeting in an isolated container](guides/getting-started.md)
or [follow a result in an existing project](guides/operating.md#start-with-the-work-and-outcome).

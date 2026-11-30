JARVIS — Build Spec for Claude Code




  JARVIS — Build Spec for Claude Code
    Nov 29, 2026 · ​@andrew



  1. Read this first
  JARVIS v2 runs on one always-on Linux computer that you control, which this spec calls
  "the box". It talks to you through your browser and drives real Claude Code sessions
  signed in to your Claude plan. It costs $0 on top of the Claude Pro or Max plan you already
  pay for. A built-in Usage Guard keeps it from eating the limits you need for everything
  else.


  How to build it with one prompt
     1. Get the free accounts: Tailscale (private access from your phone), Oracle Cloud (the
        free box, Section 11), GitHub, and the free ntfy app on your phone (notifications). A
        computer at home running Ubuntu also works as the box.
     2. Create the box (Section 11, steps 1–4), connect to it with SSH, install Claude Code, and
        sign in with your Claude account.
     3. On the box, run git clone on your empty jarvis repo, put this doc in it as SPEC.md
         (exported as Markdown), open Claude Code in that folder, and paste the prompt
         below.





JARVIS — Build Spec for Claude Code




     Read SPEC.md fully before writing any code. You are running on the box JARVIS
     will live on. Build JARVIS v2 exactly as specified, phase by phase, in the
     order of Section 12.


     Rules:
     1. Don't start a phase until every test from the previous phase passes. Run
     the tests yourself and show me the output.
     2. Where the spec gives a contract (a schema, an endpoint, a table, a file
     path, a command), follow it exactly. Where it says VERIFY, check the
     installed tool's --help output, its types, or the linked docs page first, and
     match what you find. Never guess a flag or an API shape.
     3. Everything that touches Claude Code goes through the SessionAdapter
     interface in Section 9, with a fake. The automated tests must use zero Claude
     usage.
     4. Never add a paid API key or a paid service. If something seems to need
     one, stop and ask me.
     5. Ask me only for logins, secrets, and the items marked OPEN: my plan (Pro,
     Max 5x or Max 20x), and whether to auto-confirm the dev-channel warning
     (Section 7).
     6. When a phase is done, give me a 3-line summary: what works, how to try it,
     what's next.
     7. At the end, install everything as a service (Section 11) and run the live
     smoke test (Section 12, Phase 7).



  Which sessions JARVIS can reach

    Session type                      Start it        Send it          Hear its   Approve its    See it in
                                                      instructions     progress   actions        your
                                                                                                 Claude app

    Project sessions                  Yes             Yes, two-way     Yes        Yes, through   Yes,
    JARVIS runs on the                                through the                 permission     through
    box                                               JARVIS channel              relay          Remote
                                                                                                 Control

    Your sessions on                  You start it,   Yes              Yes        Yes            If Remote
    other computers                   then JARVIS                                                Control is
    (with the JARVIS                  attaches                                                   on
    channel added)





JARVIS — Build Spec for Claude Code




    Session type                      Start it      Send it          Hear its            Approve its   See it in
                                                    instructions     progress            actions       your
                                                                                                       Claude app

    Cloud sessions at                 Yes: claude   Yes: claude -p   No reply comes      No            Yes
    claude.ai/code                    --cloud       "msg" --cloud    back. JARVIS
                                      "task"        <id>             watches GitHub
                                                                     for its branch or
                                                                     PR

    Routines with an API              Yes: one      No               Only the session    No            Yes
    trigger                           HTTP POST                      URL

    Regular claude.ai                 No            No               No                  No            n/a
    chats


  The cloud row comes from the docs. A follow-up queues a message into that session from
  any computer where you've signed in, and the command exits without waiting for a reply
  (source). Threads in a Claude Code Project are usually cloud sessions, so the cloud row
  probably applies to them too. VERIFY that with one thread before relying on it.


  Limits to know before you start
         Everything uses your plan's limits. Your chats count toward the same weekly limit as
         Claude Code (source). The Usage Guard (Section 10) stops JARVIS before it eats your
         homework time.
         The voice is slower than Gemini Live. It uses the browser's free speech recognition
         and speech, so replies from Claude take a few seconds. Simple commands are
         answered instantly with no Claude usage at all (Section 6).
         Channels are a research preview. Custom channels need the --dangerously-load-
         development-channels flag, which shows a warning screen every time Claude Code
         starts (source).
         Cloud sessions are send-only. JARVIS can start them and steer them, but it can't read
         their replies directly.
         The free box is small. Oracle's free tier is now 2 Arm cores and 12 GB of memory.
         Instances over the new limit were shut down (source). Claude Code needs 4 GB+ of
         RAM on the machine (source), so plan on the brain plus 2–3 project sessions at once.
         No spec can promise zero bugs on the first run. This one gets close with exact
         contracts, a fake for everything, and tests that gate every phase.





JARVIS — Build Spec for Claude Code




  2. Requirements
  JARVIS v2 has 24 requirements. R19–R24 cover the Usage Guard and the extra kinds of
  session it can reach. Each requirement has a test, and Section 12 says which phase builds
  it.


     ID         Requirement                           Acceptance test

     R1         Live voice conversation.              Ask a question. A router command starts
                                                      answering within 1 s of you stopping. A
                                                      brain answer starts within 6 s, and a
                                                      "thinking" sound plays within 300 ms.

     R2         Auto-send when you stop talking. No   Say a sentence and pause. It sends after 1.2
                Enter key.                            s of silence with no click. A pause after
                                                      "and…" or "um…" waits 2 s instead.

     R3         Barge-in.                             In headphone mode, talking over JARVIS
                                                      stops its voice within 300 ms. In any mode,
                                                      tapping the orb or pressing Space stops it
                                                      right away.

     R4         Acts like a normal LLM.               "Explain eigenvalues simply" gets a direct
                                                      answer. "What's the news on X today?"
                                                      uses web search and names the source.

     R5         Text chat with the same memory.       Type a message, then switch to voice and
                                                      ask "what did I just type?" It knows.

     R6         Knows every project and session.      "What's running?" lists box projects,
                                                      attached sessions and cloud sessions,
                                                      each with its status.

     R7         Sends work to a project by name.      "Tell Retina to add setup steps to the
                                                      README." Within 10 s the Retina session
                                                      gets the message and JARVIS confirms.

     R8         Understands loose names.              "The eye project" resolves to Retina.ai. If
                                                      two names match, JARVIS asks which one.

     R9         Gives updates on its own.             Start, finish, blocked and approval updates
                                                      are spoken within 3 s of the report, never
                                                      while you're talking. They use no Claude
                                                      usage.





JARVIS — Build Spec for Claude Code




     ID         Requirement                          Acceptance test

     R10        Status on demand with no Claude      "What's Retina doing?" reads back the last
                usage.                               report. The brain is never called.

     R11        Steer or stop a running project.     "Stop Retina." Its session stops within 3 s.
                                                     "Tell Retina to work on tests instead" stops
                                                     it and starts the new task.

     R12        Asks before risky moves.             A blocked action in a project session
                                                     reaches you as "Retina wants to run X.
                                                     Allow?" Your yes or no goes back to Claude
                                                     Code.

     R13        Delivers results.                    When a task finishes, JARVIS says what
                                                     changed and shows the branch and PR
                                                     links.

     R14        Add a project by voice.              "Add a project called SAT Dive from
                                                     github.com/me/sat-dive." It's cloned on the
                                                     box and accepts tasks.

     R15        Reaches you when you're away.        Close the tab. A task finishes. Your phone
                                                     gets an ntfy notification within 60 s.

     R16        Works from anywhere, all the time.   On your phone, on mobile data, with your
                                                     laptop off, open JARVIS and start a task.

     R17        Private.                             The JARVIS URL doesn't load on a device
                                                     outside your tailnet. On your tailnet, every
                                                     API route still returns 401 without logging
                                                     in.

     R18        Costs $0 extra.                      install/check-zero-cost.sh finds no
                                                     paid API keys in the config or environment,
                                                     and its checklist confirms extra usage is
                                                     off on your Claude account.

     R19        Usage meter.                         The dashboard and "how much usage do I
                                                     have?" show your 5-hour and weekly
                                                     percentages and when they reset, taken
                                                     from Claude Code itself.





JARVIS — Build Spec for Claude Code




     ID         Requirement                             Acceptance test

     R20        Usage Guard throttles automatically.    Fake a reading of 80% weekly. JARVIS
                                                        switches to Essentials mode, refuses new
                                                        project tasks without "override", and says
                                                        why.

     R21        Common commands cost nothing.           The 12 router intents in Section 6 run with
                                                        no brain call. A test counts the brain
                                                        messages and finds zero.

     R22        Cloud sessions.                         "Start a cloud task on Retina: fix the flaky
                                                        test." A claude.ai/code session appears.
                                                        "Tell that cloud task to add a comment"
                                                        queues a follow-up.

     R23        Attach a session from another           Start Claude Code on your laptop with the
                computer.                               JARVIS channel. It shows up in JARVIS as
                                                        an attached session and can take
                                                        instructions.

     R24        Box sessions show in your Claude app.   Every project session JARVIS starts also
                                                        appears in the Claude app on your phone
                                                        through Remote Control.




  3. Architecture
  Everything runs on the box. A small Node server holds the web app, the router, the Usage
  Guard and a hub. Claude Code sessions plug into that hub through the JARVIS channel.
  Your phone reaches the box privately over Tailscale. The only outside services are your
  Claude plan, GitHub and ntfy, and all three are free.





JARVIS — Build Spec for Claude Code




  JARVIS v2 architecture · your devices, the box, free outside services

  The router is what keeps usage low. Anything it understands is answered by plain code,
  and only open-ended requests go to the brain.


  What happens when you say "Tell Retina to add tests"
     1. The browser turns your speech into text and sends it after 1.2 s of silence, over a
        WebSocket to the box.
     2. The router matches "tell <project> to <instruction>" and resolves "Retina" to
         Retina.ai. The brain is never called.
     3. The Usage Guard checks the mode and how many projects are running. It allows the
        task, or queues it.
     4. The hub sends the instruction to the Retina session's JARVIS channel. The channel
         pushes it into Claude Code as a <channel> event.
     5. JARVIS says "Sent to Retina" in the browser's voice. Total Claude usage so far: zero.
     6. Retina works, calling the channel's report tool at each milestone. Each report is
         spoken from a template, so it uses no extra Claude.
     7. If Retina hits a blocked action, Claude Code relays the permission prompt through the
         channel. JARVIS asks you and sends back allow or deny .



JARVIS — Build Spec for Claude Code




     8. Retina reports done with its branch. The server opens the PR through GitHub's API
         and tells you, out loud and on ntfy if you're away.

  Open-ended things like "what should I build next for Retina?" skip step 2 and go to the
  brain session. The brain answers through the channel's reply tool and can call the same
  project tools itself.


  4. Tech stack and the $0 budget
  Every part of JARVIS v2 is free or already paid for. The one cost is your Claude plan's
  usage limits, which Section 10 protects.


     Layer                        Choice                                    Cost

     Voice in                     Browser Web Speech API                    $0
                                  ( SpeechRecognition , or
                                      webkitSpeechRecognition in Chrome,
                                  Edge and Safari) (source)

     Voice out                    Browser speechSynthesis                   $0

     Brain                        A Claude Code session on your plan,       Plan usage
                                  model sonnet , limited to JARVIS tools
                                  plus WebSearch and WebFetch

     Project                      One Claude Code session per project on    Plan usage
     workers                      the box, with Remote Control on

     Bridge                           jarvis-channel : an MCP server with   $0
                                  the claude/channel and
                                      claude/channel/permission
                                  capabilities (source)

     Cloud tasks                      claude --cloud and claude -p --       Plan usage (no separate
                                  cloud <id> , run from the box's CLI       charge for the cloud
                                                                            computer) (source)

     Usage meter                  The rate_limits field in Claude Code's    $0
                                  statusline JSON: five_hour and
                                   seven_day percentages and reset times
                                  (source)





JARVIS — Build Spec for Claude Code




     Layer                        Choice                                    Cost

     Server                       Node 22, TypeScript 5, Fastify 5, ws ,    $0
                                  Zod, better-sqlite3 ,
                                  @modelcontextprotocol/sdk , pino

     Session                          tmux , one named tmux session per     $0
     runner                       Claude Code session

     Box                          Oracle Always Free Ampere A1: 2 OCPU,     $0
                                  12 GB, Ubuntu 24.04 ARM. Or any
                                  always-on Ubuntu 22.04+ machine with
                                  4 GB+ RAM

     Private access               Tailscale Serve: HTTPS at                 $0
                                      https://jarvis.<tailnet>.ts.net ,
                                  only reachable from your own devices.
                                  Free for personal use (source)

     Notifications                ntfy app on your phone, server POSTs to   $0
                                  a private topic

     Pull requests                GitHub REST API with a fine-grained       $0
                                  token

     Web app                      React 19, Vite, Tailwind                  $0

     Tests                        Vitest, Playwright, plus a FakeClaude     $0
                                  that acts like a Claude Code session



  What was dropped from v1, and why
         OpenAI Realtime voice. Billed per use. Kept only as an optional adapter that's off
         unless you add a key yourself, which R18 flags.
         Claude Managed Agents. Billed at API rates plus a runtime fee. Replaced by Claude
         Code sessions on your plan.
         Fly.io. Paid. Replaced by the free box.
         Gemini Live free tier. Not reliable enough to depend on. One developer reported the
         newer live model isn't on the free tier (source), and another team moved to a paid
         project after free-tier stalls (source).





JARVIS — Build Spec for Claude Code




  5. Voice layer (free, in the browser)
  The browser does all the listening and speaking. The box only ever sees text. That makes
  voice free and keeps the server simple. The trade-off is that it's less natural than a real
  speech-to-speech model.


  Listening ( web/src/voice/Listener.ts )
     1. const SR = window.SpeechRecognition || window.webkitSpeechRecognition . If
       it's missing (Firefox), hide the orb and show a hold-to-type box instead.
     2. Set continuous = true , interimResults = true , lang = 'en-US' .
     3. Chrome ends recognition on its own after a while, so restart it in onend whenever the
         mic should still be on.
     4. Auto-send. On every result, restart a timer. When it fires, send the transcript.
                The timer is 1200 ms by default (setting voice.silenceMs ).
                It's 2000 ms if the last word is a filler or a joining word: um, uh, and, but, so, or, the,
                to, because.
                Ignore a transcript that's only filler words.
     5. Send { type: "user_text", text, channel: "voice" } over the WebSocket /ws .
         Clear the transcript.


  Speaking ( web/src/voice/Speaker.ts )
     1. Split each reply into sentences and queue them as SpeechSynthesisUtterance s, so
        stopping is instant.
     2. Voice: the setting voice.name . By default, pick the first available English voice that
         has "Google", "Samantha" or "Natural" in its name.
     3. stop() calls speechSynthesis.cancel() and empties the queue.


  Barge-in modes (setting voice.mode )
         Headphones (default on desktop). Recognition stays on while JARVIS talks. Any
         interim result with 2 or more words calls stop() and the new speech is handled.
         Speaker (default on phones). Recognition pauses while JARVIS talks, so it doesn't
         hear itself. Tap the orb or press Space to stop it and start listening.





JARVIS — Build Spec for Claude Code




  Hiding the wait
         Router answers come back in under 1 s, so nothing is needed.
         Brain requests play a short soft chime within 300 ms and turn the orb amber. If there's
         no reply after 6 s, say "Still thinking" once.
         Keep brain replies short (Section 6), because speech is slow to listen to.


  Phones
         iPhone: use JARVIS in a normal Safari tab. One developer reported that Safari on
         iPhone won't allow speech recognition once the page is installed to the Home Screen
         (source). Notifications come through the ntfy app instead, so no Home Screen install
         is needed.
         Android: Chrome works best.
         Phones pause the mic when you switch apps, so voice only works with JARVIS open
         on screen. Updates still reach you through ntfy.


  Screen
  A full-screen orb shows four states: idle (grey), listening (blue pulse), thinking (amber),
  speaking (white). Under it are live captions. Next to it are a usage chip ("5h 34% · week
  52% · Normal"), a keyboard button for text mode, and a Projects drawer.


  Optional paid upgrade (off by default)
   VoiceAdapter keeps a realtime option for OpenAI's Realtime API. It's only enabled if
   OPENAI_API_KEY is set, and R18's check reports it as a cost. Build it last (Phase 8), if at all.



  6. Router and brain
  Every message you send goes to the router first. If the router recognizes it, plain code
  handles it for free. Only what it can't match goes to the brain, a Claude Code session. In
  normal use, most project commands should never reach Claude.


  The router ( server/src/router/ )
  It's an ordered list of patterns. Each one has a regex or keyword rule, a project-name slot
  resolved as below, and a handler. The first match wins. A pattern that matches but can't
  resolve its project name passes the whole message to the brain.





JARVIS — Build Spec for Claude Code




     #          Intent                Example phrases                     What happens (no Claude usage)

     1           list                 "what are my projects", "what's     Speaks each project and session
                                      running"                            with its status

     2           status               "what's Retina doing", "how's       Reads the project's last report
                                      Retina"                             line and how long ago it was

     3           send                 "tell Retina to …", "have Retina    Sends the rest of the sentence as
                                      …", "ask Retina to …"               the task (Section 7). Adding
                                                                          "override" bypasses Essentials
                                                                          mode once

     4           redirect             "tell Retina to stop and …", "…     Stops the session, then sends the
                                      instead"                            new task

     5           stop                 "stop Retina", "cancel Retina"      Stops the session (Section 7)

     6           approve              "yes", "allow it", "go ahead"       Only while exactly one approval is
                                                                          pending: sends allow . With
                                                                          several pending, asks "Which one:
                                                                          1, 2 or 3?"

     7           deny                 "no", "deny", "don't"               Same rules as approve, sends
                                                                          deny

     8           result               "read me Retina's summary",         Reads the last task's SUMMARY
                                      "what did Retina do"                and the PR link

     9           usage                "how much usage do I have",         Reads the 5-hour and weekly
                                      "what mode are you in"              percentages, their reset times, and
                                                                          the Guard mode

     10          mute                 "mute updates for 30 minutes",      Sets muted_until . Approvals still
                                      "unmute"                            come through

     11          cloud                "start a cloud task on Retina: …"   Runs claude --cloud in that
                                                                          project's folder (Section 7)

     12          repeat               "say that again", "repeat"          Speaks the last thing JARVIS said
                                                                          again


  Tests: each intent needs 5 phrasings that match and 5 near-misses that fall through to the
  brain. A counter test checks that intents 1–12 never send anything to the brain.





JARVIS — Build Spec for Claude Code




  Resolving project names ( server/src/projects/resolve.ts )
     1. Normalize: lowercase, strip punctuation, drop the words "project", "the", "app" and
        "my", and drop .ai and .com .
     2. An exact match on a name or alias wins.
     3. Otherwise, fuzzy match with Fuse.js over names and aliases at threshold 0.4. Accept a
        single hit scoring under 0.25, or a best hit at least 0.15 better than the next.
     4. Anything else returns ambiguous (with the top 3) or not found.
     5. Tests: "eye project" → Retina.ai, "retna" → Retina.ai, "sat" with two SAT projects →
        ambiguous.


  The brain session
         Folder: ~/jarvis/brain , a plain folder that is not a git repo.
         Started by the supervisor as tmux session jarvis-brain with claude --model
         sonnet --dangerously-load-development-channels server:jarvis . Its
         environment includes JARVIS_ROLE=brain . VERIFY the flags with claude --help .
         Permissions ( ~/jarvis/brain/.claude/settings.json ): allow mcp__jarvis__* ,
          WebSearch and WebFetch . Deny Bash , Edit , Write and Read . The brain doesn't
         need files, and fewer tools means a smaller context and lower risk.
         Messages in: the router sends what it doesn't handle, plus the last 6 exchanges for
         context. They arrive as <channel source="jarvis" kind="user" msg_id="…"> .
         Messages out: the brain must answer by calling reply(msg_id, text) . The server
         speaks or shows whatever arrives there.





JARVIS — Build Spec for Claude Code




  Brain CLAUDE.md (keep it under 60 lines, since it's sent with every turn)

     You are JARVIS, the personal assistant of {{USER_NAME}}. Your replies are
     spoken aloud.


     - Always answer by calling the reply tool with the msg_id from the <channel>
     tag. Text you write outside reply is never seen.
     - Keep spoken replies to 1-3 short sentences. No lists, no markdown, no code.
     Offer more only if asked.
     - You're also a normal assistant: explain, brainstorm, help with schoolwork.
     For current facts, use WebSearch, then name the source in one phrase.
     - You manage coding projects through the jarvis tools. Never claim a project
     did something unless a tool result says so.
     - Before calling send_to_project, rewrite the user's request into a clear,
     specific task of at most 5 sentences. Precise tasks waste less of the user's
     usage.
     - If a tool returns over_budget or a Guard mode refusal, explain it in one
     sentence and offer the override.
     - Don't start project work on your own initiative. Only do what the user
     asked.


     Recent context (rewritten by the server each night):
     {{RECENT_CONTEXT}}



  Brain tools (from jarvis-channel when JARVIS_ROLE=brain )

     Tool                             Arguments        Returns

      reply                           msg_id, text     { ok }

      list_sessions                   none             Projects, attached sessions and cloud
                                                       sessions, with status

      project_status                  project          Last 5 reports, the pending approval if
                                                       any, branch and PR

      send_to_project                 project, task,   { status: "sent" | "queued" |
                                      override?        "ambiguous" | "not_found" |
                                                       "guard_blocked", reason? }

      stop_project                    project          { ok }





JARVIS — Build Spec for Claude Code




     Tool                             Arguments         Returns

      answer_approval                 approval_id,      { ok }
                                      decision

      add_project                     name, repo_url,   { ok, project }
                                      aliases?

      start_cloud_task                project, task     { ok, session_id, url }

      message_cloud_session           session, text     { ok }

      usage_status                    none              { five_hour_pct, seven_day_pct,
                                                        resets, mode }


  They all run the same server code as the router, so the Usage Guard applies whichever
  way a request comes in.


  Text chat
  Typed messages take the same path as speech: router first, then brain. Replies show as
  text and aren't spoken unless voice is on. Voice and text both write to messages , so they
  share one memory.


  7. Sessions: the channel, projects, attached and cloud
  One small program, jarvis-channel , connects every Claude Code session to JARVIS.
  Project sessions run in tmux on the box. Sessions on other computers can attach. Cloud
  sessions are driven through the CLI.


  7.1 jarvis-channel ( channel/src/index.ts )
  Claude Code starts it as a stdio MCP server. It's registered once, at user scope, under the
  name jarvis : claude mcp add --scope user jarvis -- node
  /opt/jarvis/channel/dist/index.js (VERIFY the syntax with claude mcp add --
  help ). On start it reads JARVIS_ROLE ( brain , worker or attached ), JARVIS_SESSION
  (its name) and JARVIS_HUB_URL / JARVIS_HUB_TOKEN . Then it opens a WebSocket to the
  hub.





JARVIS — Build Spec for Claude Code




     const mcp = new Server(
          { name: 'jarvis', version: '1.0.0' },
          {
              capabilities: {
                 experimental: { 'claude/channel': {}, 'claude/channel/permission': {}
     },
                tools: {},
              },
              instructions: ROLE_INSTRUCTIONS[role], // below
          },
     );
     // hub -> Claude: one message from JARVIS
     hub.on('message', (m) => mcp.notification({
          method: 'notifications/claude/channel',
       params: { content: m.text, meta: { kind: m.kind, msg_id: m.id } }, // meta
     keys: letters, digits, _ only
     }));
     // Claude Code -> hub: a permission prompt opened
     mcp.setNotificationHandler(PermissionRequestSchema, ({ params }) =>
     hub.send({ type: 'permission_request', ...params }));
     // hub -> Claude Code: your verdict
     hub.on('verdict', (v) => mcp.notification({
          method: 'notifications/claude/channel/permission',
          params: { request_id: v.request_id, behavior: v.behavior }, // 'allow' |
     'deny'
     }));


  The notification format, the four permission fields ( request_id , tool_name ,
   description , input_preview ) and the verdict format all come from the channels
  reference (source). Facts to design around:

          Delivery isn't confirmed. Notifications aren't acknowledged, and if a session didn't
          load the channel, they're dropped silently. So the hub marks a task sent , and only
          marks it running when the session's first report arrives. If no report comes within
          60 s, it retries once, then shows "not responding".
          Not every dialog relays. Only tool approvals like Bash, Write and Edit are relayed.
          Project trust and MCP consent dialogs appear only in the terminal, which the
          supervisor handles (7.2).
          Only the hub can talk to the channel. It accepts messages only from the hub,
          authenticated with its token, because whoever can reply through a channel can
          approve tool use (source).




JARVIS — Build Spec for Claude Code




  Tools by role:

          worker and attached : report(kind: "started" | "progress" | "done" |
         "blocked" | "question", text, branch?, pr_url?)
          brain : the 10 tools in Section 6

  Worker instructions (sent as the instructions string, so the repo's own CLAUDE.md
  stays untouched):

     Messages from JARVIS arrive as <channel source="jarvis" kind="task"
     msg_id="...">. Treat each as a task from the user.
     - Call report(kind="started") immediately, with one line on your plan.
     - Call report(kind="progress") only at real milestones, at most every 10
     minutes. Keep it to one line.
     - Work on a new branch jarvis/<short-slug> from the default branch. Commit in
     small steps. Run the tests if there are any.
     - Never push to the default branch and never force-push. Push your branch
     when done.
     - Don't read build outputs, node_modules, data dumps or lockfiles unless the
     task needs them. They waste the user's limits.
     - Finish with report(kind="done", text="<2-4 sentence summary>", branch="
     <branch>").
     - If you're stuck, report(kind="blocked") with the reason. If you need a
     decision, report(kind="question").
     - A message with kind="wrap_up" means: stop starting new work, commit, push,
     and report done within 5 minutes.



  7.2 Project sessions on the box ( server/src/sessions/supervisor.ts )
  Folders. Each project is cloned to ~/projects/<slug> using the GitHub token. JARVIS
  writes ~/projects/<slug>/.claude/settings.local.json (VERIFY the rule syntax
  against the permissions docs):





JARVIS — Build Spec for Claude Code




     {
         "permissions": {
             "defaultMode": "acceptEdits",
         "allow": ["Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)",
     "Bash(git add:*)", "Bash(git commit:*)",
                                 "Bash(git checkout -b jarvis/:*)", "Bash(git push -u origin
     jarvis/:*)", "Bash(npm test:*)", "Bash(npm run:*)", "Bash(pytest:*)"],
         "deny": ["Bash(git push --force:*)", "Bash(git push origin main:*)",
     "Bash(git push origin master:*)", "Bash(rm -rf:*)",
                               "Read(./.env*)", "Read(./node_modules/**)", "Read(./dist/**)",
     "Read(./data/**)"]
         }
     }


  Anything not on either list opens a permission prompt, which the channel relays to you
  (R12).

  Start command:

     tmux new-session -d -s jw-<slug> -c ~/projects/<slug> \
       -e JARVIS_ROLE=worker -e JARVIS_SESSION=<slug> -e
     JARVIS_HUB_URL=ws://127.0.0.1:8080/hub -e JARVIS_HUB_TOKEN=<token> \
         "claude --model sonnet --remote-control --dangerously-load-development-
     channels server:jarvis"


  To restart a project that was stopped for being idle, add --continue , which resumes the
  latest conversation in that folder. VERIFY that --remote-control and the channels flag
  can be combined. If they can't, drop --remote-control and turn on "Enable Remote
  Control for all sessions" in /config once (source).

  Startup screens. The supervisor reads the screen with tmux capture-pane -p every 500
  ms for 30 s:

         The dev-channels warning. OPEN: if AUTO_CONFIRM_DEV_CHANNEL=true (your choice,
         made once at install), select "I am using this for local development" with tmux send-
         keys . Otherwise, send you an ntfy alert to confirm it over SSH.
         The folder trust prompt for a new project folder: answer yes, because JARVIS created
         the folder itself.
         The one-time "Enable Remote Control? (y/n)": answer y the first time only.
         Anything else unexpected: stop, save the screen text to the log, and alert you.





JARVIS — Build Spec for Claude Code




  Stopping: tmux send-keys -t jw-<slug> Escape interrupts the current turn. To
  redirect, wait for the screen to go idle (up to 5 s), then send the new task through the
  channel.

  Lifecycle:


     Situation                                    What the supervisor does

     A task arrives and no session is running     Start the session (with --continue if the
                                                  folder has one), wait for the channel to
                                                  connect, send the task

     A task arrives while the session is busy     Queue it. Send it after the done report

     Idle for 2 hours                             Type /exit , which frees about 1 GB of
                                                  RAM. The next task restarts it with --
                                                  continue

     Context over 60% while idle                  Type /compact before the next task
                                                  (context % comes from the statusline,
                                                  Section 10)

     Running longer than TASK_MAX_MINUTES         Send kind="wrap_up" , then ask you:
     (default 40)                                 "Retina has run 40 minutes. Keep going?"

     The tmux session dies                        Mark the task failed , alert you, and restart
                                                  on the next task



  7.3 Attached sessions on other computers
  To let JARVIS drive a session on your laptop:

     1. Install Tailscale on the laptop.
     2. Copy channel/dist there and run the same claude mcp add --scope user jarvis
        … command with JARVIS_ROLE=attached , JARVIS_HUB_URL=wss://jarvis.
         <tailnet>.ts.net/hub , and a device token from the dashboard.
     3. Start claude --dangerously-load-development-channels server:jarvis in any
         repo.

  It shows up in JARVIS as "attached: <laptop> · <folder>". It can take tasks, report, and
  relay approvals, but JARVIS can't start or stop it, because it's your laptop's process.





JARVIS — Build Spec for Claude Code




  7.4 Cloud sessions at claude.ai/code ( server/src/sessions/cloud.ts )
         Start: run claude --cloud "<task>" in ~/projects/<slug> . The cloud computer
         clones the GitHub remote at the current branch (source). Read the session ID from
         the output and save it as a cloud session.
         Follow-up: run claude -p "<text>" --cloud <id> --output-format json . It prints
          {ok, session_id, url} , or {ok: false, session_id, error} if the session is
         missing or archived (source).
         Add an existing one: paste its claude.ai/code URL into the dashboard, and it becomes
         steerable by name.
         Results: cloud sessions don't reply to JARVIS. While a cloud session is open, poll
         GitHub every 5 minutes for new branches or PRs created since it started. Speak them
         as done updates. A cloud session that's quiet for 3 hours is shown as "probably
         finished, check the app".
         No Escape to stop it. For a cloud session, "stop" sends a follow-up that says "Stop now
         and summarize."


  7.5 Routines (optional)
  To fire a routine you made at claude.ai/code/routines, send POST
  https://api.anthropic.com/v1/claude_code/routines/{id}/fire with the routine's
  bearer token and the header anthropic-beta: experimental-cc-routine-2026-04-01
  (source). Every successful call creates a new session, and there's no idempotency key, so
  never retry automatically (source). VERIFY the request body on the reference page.


  8. Live updates and notifications
  Updates come from the sessions' own report calls and are spoken from fixed templates,
  so they cost no extra Claude usage. The server stores each one first, so a reloaded page or
  a phone that was asleep catches up from the database.


  The path of an update
     1. A session calls report(...) , or the hub sees a permission request or a session dying.
     2. The hub writes an updates row: { id, session_id, kind, priority, text,
         created_at } .
     3. The bus (an in-process EventEmitter ) sends it to every open browser socket.
     4. Each browser shows it on screen and passes spoken kinds to the Speaker queue.



JARVIS — Build Spec for Claude Code




     5. If no browser has been connected for 60 s and the kind gets pushed, the server POSTs
        it to ntfy.


  What gets said

     Kind                  Spoken template                  Priority   Spoken?               ntfy if
                                                                                             you're
                                                                                             away?

      approval             "{project} wants to              urgent     Yes, as soon as you   Yes
                           {description}. Allow?"                      stop talking

      question             "{project} has a question:       urgent     Yes                   Yes
                           {text}"

      blocked              "{project} is stuck: {text}"     high       Yes                   Yes

      done                 "{project} finished. {first      high       Yes                   Yes
                           sentence of text}" plus "PR
                           opened" if there is one

      failed               "{project} stopped               high       Yes                   Yes
                           unexpectedly."

      guard                "Usage is at {pct}%. Switching   high       Yes                   Yes
                           to {mode}."

      started              "{project} is on it."            normal     Yes                   No

      progress             the text as-is                   low        No, screen only       No


  The description in an approval is Claude Code's own plain summary of the tool call,
  never the raw command (source). The screen shows input_preview under it.


  Speaking rules (in the browser)
         Speak only when you're not talking and JARVIS isn't already talking. Otherwise queue
         it and flush 1.5 s after both are quiet.
         Two or more queued updates are joined into one sentence: "Retina finished, and SAT
         Dive is stuck."
          mute_updates silences everything except approval and question .





JARVIS — Build Spec for Claude Code




         No reply is needed for spoken updates. You can just say "read me Retina's summary",
         which the router handles.


  ntfy push
          POST https://ntfy.sh/<NTFY_TOPIC> with the update text as the body, plus
         headers Title: JARVIS · {project} , Priority: high for urgent, and Click:
         https://jarvis.<tailnet>.ts.net/?project=<slug> .
          NTFY_TOPIC is 24+ random characters, generated at install. Anyone who knows a
         topic name can read it, so push text never includes code, file contents or tokens.
         Approvals say only "Retina needs an approval. Open JARVIS."
         Approvals can't be answered from the notification. Tapping it opens JARVIS, which is
         safer and needs no extra setup.


  9. Data model, interfaces, API and repo layout
  This section is the contract: 9 tables, 2 adapter interfaces, one WebSocket protocol, 12
  HTTP routes and one folder tree.


  Database ( server/src/db/schema.sql , runs at boot, PRAGMA
  journal_mode=WAL )

     CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT
     NULL);
     CREATE TABLE IF NOT EXISTS projects (
         slug TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, aliases TEXT NOT NULL
     DEFAULT '[]',
       repo_url TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT
     (datetime('now')));
     CREATE TABLE IF NOT EXISTS sessions (
       id TEXT PRIMARY KEY,                      -- 'brain' | 'jw-<slug>' | 'att-
     <device>-<n>' | cloud session id
         kind TEXT NOT NULL,                     -- brain|worker|attached|cloud
         project_slug TEXT, label TEXT NOT NULL, url TEXT,
       status TEXT NOT NULL DEFAULT 'stopped', --
     stopped|starting|idle|busy|waiting_approval|failed|unknown
         context_pct REAL, last_seen_at TEXT, created_at TEXT NOT NULL DEFAULT
     (datetime('now')));
     CREATE TABLE IF NOT EXISTS tasks (
       id TEXT PRIMARY KEY, session_id TEXT NOT NULL, text TEXT NOT NULL,




JARVIS — Build Spec for Claude Code




       status TEXT NOT NULL DEFAULT 'queued', --
     queued|sent|running|done|blocked|failed|stopped|guard_blocked
         overnight INTEGER NOT NULL DEFAULT 0, summary TEXT, branch TEXT, pr_url
     TEXT,
       created_at TEXT NOT NULL DEFAULT (datetime('now')), started_at TEXT,
     finished_at TEXT);
     CREATE TABLE IF NOT EXISTS updates (
         id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT, task_id TEXT,
         kind TEXT NOT NULL, priority TEXT NOT NULL, text TEXT NOT NULL,
         created_at TEXT NOT NULL DEFAULT (datetime('now')));
     CREATE TABLE IF NOT EXISTS approvals (
         request_id TEXT PRIMARY KEY, session_id TEXT NOT NULL, tool_name TEXT NOT
     NULL,
       description TEXT NOT NULL, input_preview TEXT,
         status TEXT NOT NULL DEFAULT 'pending', -- pending|allow|deny|expired
         created_at TEXT NOT NULL DEFAULT (datetime('now')), answered_at TEXT);
     CREATE TABLE IF NOT EXISTS messages (
       id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, channel TEXT NOT
     NULL,
         handled_by TEXT NOT NULL, -- router|brain
       content TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
     CREATE TABLE IF NOT EXISTS usage_samples (
         id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT,
         five_hour_pct REAL, five_hour_resets_at INTEGER, seven_day_pct REAL,
     seven_day_resets_at INTEGER,
       context_pct REAL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
     CREATE TABLE IF NOT EXISTS session_minutes (
         session_id TEXT NOT NULL, day TEXT NOT NULL, busy_minutes REAL NOT NULL
     DEFAULT 0,
       PRIMARY KEY (session_id, day));


   session_minutes stands in for per-project usage. Plans don't report tokens per session,
  so busy time is the closest measure.





JARVIS — Build Spec for Claude Code




  Adapter interfaces ( server/src/adapters/types.ts )

     export interface SessionAdapter {                  // real: tmux + claude CLI;
     fake: FakeClaude
         start(s: { id: string; cwd: string; role: 'brain' | 'worker'; model:
     string; resume: boolean }): Promise<void>;
         isRunning(id: string): Promise<boolean>;
         screen(id: string): Promise<string>;           // tmux capture-pane -p
         keys(id: string, keys: string[]): Promise<void>; // tmux send-keys
         stop(id: string): Promise<void>;
     }
     export interface CloudAdapter {                    // real: claude --cloud; fake:
     records calls
         start(p: { cwd: string; task: string }): Promise<{ sessionId: string; url:
     string }>;
       send(p: { sessionId: string; text: string }): Promise<{ ok: boolean;
     error?: string }>;
     }


   FakeClaude connects to the hub as a channel client and plays scripts: started → progress
  → an approval request → done with a branch. As the brain, it answers reply with canned
  text. Every test in Phases 0–6 uses fakes, so the test suite uses zero plan usage.


  WebSocket protocol
          /ws (browser ↔ server, cookie auth). In: user_text {text, channel} , approve
         {request_id, decision} , stop_speaking . Out: assistant_text {text, speak} ,
          update {...} , usage {five_hour_pct, seven_day_pct, mode} , state {sessions,
         approvals} .

          /hub (channel ↔ server, token auth). In: hello {role, session} , tool_call
         {name, args, call_id} , permission_request {...} . Out: message {id, kind,
         text} , tool_result {call_id, result} , verdict {request_id, behavior} .


  HTTP routes

     Route                                  Purpose

      POST /api/login , POST                Passphrase login. 5 tries per 15 min
     /api/logout





JARVIS — Build Spec for Claude Code




     Route                                               Purpose

      GET /api/state                                     Sessions, projects, pending approvals, usage,
                                                         Guard mode

      GET /api/messages?limit=50                         Chat history

      GET /api/updates?since=<id>                        Catch-up after a reconnect

      POST /api/projects                                 Add a project {name, repoUrl, aliases?}

      POST /api/cloud-sessions                           Add an existing cloud session by URL

      POST /api/devices                                  Create a device token for an attached laptop

      PUT /api/settings                                  Guard thresholds, plan, voice settings

      POST /internal/statusline                          Localhost only: usage samples from
                                                          bin/statusline.js

      GET /healthz                                        { ok, db, hub_clients, tmux_sessions,
                                                         guard_mode }



  Repo layout

     jarvis/
       SPEC.md   README.md  package.json   .env.example
       server/src/ index.ts env.ts bus.ts auth.ts hub.ts
                                      router/ (intents.ts, router.ts)    projects/ (resolve.ts,
     service.ts)
                                      sessions/ (supervisor.ts, screens.ts, cloud.ts, github.ts)
                    guard/ (guard.ts, modes.ts)                      notify/ntfy.ts      db/
     (schema.sql, db.ts)
                      adapters/ (types.ts, tmux.ts, cloudCli.ts, fakes/)
         channel/src/ index.ts tools.ts instructions.ts
         web/src/     App.tsx voice/(Listener.ts, Speaker.ts, Orb.tsx) chat/
     projects/ usage/UsageChip.tsx
       bin/         statusline.js check-zero-cost.sh
       install/     install.sh jarvis.service brain/CLAUDE.md
     brain/settings.json
       test/        unit/ integration/ e2e/





JARVIS — Build Spec for Claude Code




  10. Usage Guard, cost controls and security
  The Usage Guard reads your real plan usage from Claude Code and switches JARVIS into
  four modes, from Normal to Router-only. By default it never lets JARVIS use the last 25%
  of your weekly limit, which is left for you. Ten built-in token savers cut how much each
  request costs, and a check script proves the setup costs $0.


  10.1 The usage meter ( bin/statusline.js )
  At install, JARVIS sets ~/.claude/settings.json on the box to "statusLine": {
  "type": "command", "command": "node /opt/jarvis/bin/statusline.js" } . Claude
  Code pipes JSON to that script on every screen update. The script:

     1. Reads rate_limits.five_hour.used_percentage / resets_at ,
          rate_limits.seven_day.used_percentage / resets_at , and
          context_window.used_percentage .
     2. POSTs them to http://127.0.0.1:8080/internal/statusline together with
          JARVIS_SESSION , without waiting for an answer.

     3. Prints one short line, like 5h 34% · wk 52% · ctx 18% .

  Facts to handle:

         Rate limits only appear for Pro and Max subscribers, after the first response in a
         session (source).
         Each window can be missing, and Claude Code drops a window once its reset time
         passes, so read them with // empty style fallbacks (source).
         There's a bug report of rate_limits vanishing from the JSON in one version
         (source). If no sample has arrived in 30 minutes, the Guard treats usage as "unknown".
         The docs also list a spend_limit window. VERIFY what it reports. If it shows extra-
         usage spending, alert you to turn extra usage off.
         Usage you spend outside JARVIS, like chats on your phone, only shows up after
         JARVIS's next Claude response. So the Guard re-checks right after a task's first
         response and stops early if the mode changed.





JARVIS — Build Spec for Claude Code




  10.2 Guard modes ( server/src/guard/modes.ts )

    Mode              Starts when (either    Parallel project    Models            Brain       New tasks
                      one)                   sessions

    Normal            5h under 50% and       Plan default: Pro   Sonnet. Opus      On          Allowed
                      week under 55%         1, Max 5x 2, Max    only if you say
                                             20x 3               "use Opus"

    Saver             5h 50%+ or week        1                   Sonnet only       On, 1-      Allowed
                      55%+, or usage                                               sentence
                      unknown                                                      replies

    Essentials        5h 75%+ or week        No new ones.        Sonnet only       Questions   Need "override"
                      70%+                   Running tasks                         only
                                             finish

    Router-           5h 90%+ or week        0. Running tasks    n/a               Paused      Refused, with an
    only              at your reserve line   get wrap_up                                       offer to add it to the
                      (default 75%)                                                            overnight queue


         Weekly reserve. The setting guard.weeklyReservePct defaults to 25. JARVIS stops
         all its own work at 75% of your weekly limit, so the rest stays yours for chats and
         homework.
         No flip-flopping. JARVIS only moves back to a less strict mode once usage is 5 points
         below the threshold.
         Announced. Every mode change sends a guard update: "Usage is at 76% for the
         week. I'm switching to Essentials." The orb chip shows the mode.
         Settings. Every threshold is in PUT /api/settings . The plan (OPEN, asked at install)
         sets the parallel-session default.


  10.3 Overnight queue
  Say "tonight" or "overnight" in a task ("tell Retina tonight to write tests for the parser"). It
  waits until 00:30–06:30 Central (setting guard.overnightWindow ) and then runs within
  Guard rules. That uses 5-hour windows while you sleep, keeping your daytime window
  free. It still counts toward the weekly limit, and the reserve still applies. At 07:00 an ntfy
  message summarizes what ran.





JARVIS — Build Spec for Claude Code




  10.4 The ten built-in token savers

     #          Saver                                                  Where it lives

     1          Router handles 12 common intents with no Claude        Section 6
                call

     2          Updates spoken from templates, not by asking the       Section 8
                brain

     3          Brain runs on Sonnet, has no file tools, and keeps     Section 6
                CLAUDE.md under 60 lines

     4          Brain gets only the last 6 exchanges. It restarts at   supervisor
                04:00 daily, and early if its context passes 50%

     5          Brain rewrites vague requests into short, precise      brain CLAUDE.md
                tasks before sending them

     6          Project sessions use Sonnet by default. Opus only      supervisor + Guard
                on request, and only in Normal mode

     7          Read-deny rules for node_modules , dist , data         Section 7.2
                and .env*

     8           /compact at 60% context, and /exit after 2            Section 7.2
                hours idle

     9          40-minute task cap with wrap_up , then JARVIS          Section 7.2
                asks you before continuing

     10         Daily 21:00 report: 5h and weekly %, busy minutes      guard/report.ts
                per project, and how many requests the router
                answered for free



  10.5 Staying at $0 ( bin/check-zero-cost.sh , also run at every boot)
          Fails if ANTHROPIC_API_KEY is set anywhere on the box. Claude Code would then use
          pay-as-you-go API billing instead of your plan. Remote Control even reports
          "ANTHROPIC_API_KEY is set, so this session is using API-key auth" (source).
          Warns if OPENAI_API_KEY or any other paid key is set.
          Warns if the box is over Oracle's free shape of 2 cores and 12 GB, read from /proc .





JARVIS — Build Spec for Claude Code




         Prints a manual checklist: extra usage off in Claude → Settings → Usage, the Oracle
         account still on Always Free, and Tailscale on the free personal plan.


  10.6 Security
         No public ports. JARVIS listens on 127.0.0.1:8080 , and Tailscale Serve is the only
         way in. The Oracle firewall allows only SSH. Once Tailscale works, you can limit SSH to
         the tailnet too.
         Passphrase login on top of Tailscale. bcrypt hash, a signed httpOnly cookie that
         lasts 30 days, and 5 tries per 15 minutes.
         Hub token. Channels must present JARVIS_HUB_TOKEN , 32 random bytes. Attached
         laptops get their own device tokens, which you can revoke from the dashboard.
         Secrets live in /etc/jarvis.env with chmod 600 , owned by the jarvis user:
          JARVIS_PASSPHRASE_HASH , SESSION_SECRET , JARVIS_HUB_TOKEN , GITHUB_TOKEN ,
          NTFY_TOPIC . Claude Code's own login stays in its normal place under the jarvis
         user.
         GitHub. Use a fine-grained token for only your JARVIS repos, with Contents and Pull
         requests set to read and write. Turn on branch protection for main in each repo, so
         even a confused agent can't break it.
         What the dev-channels warning means. It's there because a channel can put text into
         your session. JARVIS's channel only accepts its own hub, behind a token, and the hub
         only listens on localhost and your tailnet.



  11. Installing on the box
  JARVIS installs as one systemd service on a free Oracle Arm server, or on any always-on
  Ubuntu computer. You reach it only through Tailscale. The install takes about an hour,
  mostly waiting on sign-ups.


  Step 1 — Create the box (Oracle Always Free)
     1. Sign up at cloud.oracle.com/free. It asks for a card to verify you, but Always Free
         resources aren't charged.
     2. Create an instance with image Ubuntu 24.04 (aarch64), shape VM.Standard.A1.Flex,
        2 OCPU and 12 GB of memory, and a 50 GB boot volume. Add your SSH public key.
     3. Stay at or under 2 OCPU and 12 GB. That's the current free limit (source), and in 2026
         Oracle shut down free instances that were over it (source).




JARVIS — Build Spec for Claude Code




     4. If A1 capacity is "out of host capacity", try another availability domain or try again later.
         Don't use the tiny 1 GB AMD shape, because Claude Code needs 4 GB+ RAM.

  Home computer instead: any always-on machine running Ubuntu 22.04+ or Debian with 4
  GB+ RAM. Stop it from sleeping with sudo systemctl mask sleep.target
  suspend.target hibernate.target hybrid-sleep.target , then follow the same steps
  from Step 2.


  Step 2 — Base software (over SSH)

     sudo adduser --disabled-password jarvis && sudo usermod -aG sudo jarvis
     sudo apt update && sudo apt install -y git tmux jq curl build-essential
     curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt
     install -y nodejs
     sudo -iu jarvis
     curl -fsSL https://claude.ai/install.sh | bash   # the native installer
     detects ARM64
     claude   # then type /login and sign in with your Claude Pro or Max account
     (not an API key)


  The native installer is the documented method for Linux and supports ARM64 (source).


  Step 3 — Tailscale (private HTTPS)

     curl -fsSL https://tailscale.com/install.sh | sh
     sudo tailscale up --hostname jarvis
     # In the Tailscale admin console: DNS page -> enable HTTPS Certificates
     sudo tailscale serve --bg 8080


  Serve proxies HTTPS to the local port and is only reachable from devices on your tailnet. It
  needs HTTPS certificates turned on for the tailnet first (source). Your URL is
  https://jarvis.<tailnet>.ts.net .


  Step 4 — Build JARVIS
  Clone your jarvis repo into /home/jarvis/jarvis , add SPEC.md , run claude there,
  and paste the kickoff prompt from Section 1. Claude Code builds Phases 0–6, then runs
   install/install.sh .





JARVIS — Build Spec for Claude Code




  What install/install.sh does
     1. npm ci && npm run build for the server, channel and web app. Copies the output to
          /opt/jarvis .
     2. Asks for the passphrase, the GitHub token, your plan (Pro / Max 5x / Max 20x) and
        whether to auto-confirm the dev-channel warning. Generates SESSION_SECRET ,
          JARVIS_HUB_TOKEN and NTFY_TOPIC . Writes /etc/jarvis.env with chmod 600 .
     3. Registers the channel with claude mcp add --scope user jarvis -- node
         /opt/jarvis/channel/dist/index.js .
     4. Merges the statusLine setting into ~/.claude/settings.json .
     5. Creates ~/jarvis/brain with CLAUDE.md and .claude/settings.json from
          install/brain/ .
     6. Installs and starts the service below, then runs bin/check-zero-cost.sh .

     # /etc/systemd/system/jarvis.service
     [Unit]
     Description=JARVIS
     After=network-online.target tailscaled.service
     Wants=network-online.target


     [Service]
     User=jarvis
     EnvironmentFile=/etc/jarvis.env
     WorkingDirectory=/opt/jarvis
     ExecStart=/usr/bin/node server/dist/index.js
     Restart=always
     RestartSec=5


     [Install]
     WantedBy=multi-user.target


  The tmux sessions belong to the jarvis user, so they survive server restarts. On boot,
  the supervisor adopts any jw-* sessions that are still running instead of starting
  duplicates.


  Step 5 — Your devices
         Phone and laptop: install Tailscale and sign in with the same account. Open
         https://jarvis.<tailnet>.ts.net . On iPhone use a normal Safari tab (Section 5).





JARVIS — Build Spec for Claude Code




         Notifications: install ntfy and subscribe to the topic shown on JARVIS's Settings
         page.
         Claude app: box sessions appear under Code through Remote Control.


  Backups and updates
         Every night at 03:30, SQLite's .backup command copies the database to ~/jarvis-
         backups/ , keeping 7 copies. The project code already lives on GitHub.
         To update JARVIS: git pull && npm run build && sudo systemctl restart
         jarvis .

         Claude Code updates itself. After an update, the supervisor restarts idle sessions one
         at a time, so new versions load without cutting off running work.


  12. Build plan
  There are 8 phases, plus one optional. Each ends with tests that must pass before the
  next starts. Automated tests use FakeClaude and cost no plan usage. Live checks are
  short and marked with their rough cost.


  Phase 0 — Skeleton
  npm workspaces ( server , channel , web ), TypeScript strict , ESLint, Vitest,
  Playwright, env.ts , DB boot, /healthz , both adapter interfaces with fakes.

          npm run build , npm run lint and npm test all pass
         An empty DATABASE_PATH creates all 9 tables
         Starting with ANTHROPIC_API_KEY set exits with the error from Section 10.5


  Phase 1 — Server, login, router, text chat (R5, R8, R10, R17, R21)
  Auth, /ws , the router with all 12 intents, the project resolver, the chat screen, and the
  brain path wired to a FakeClaude brain.

         Every /api route and /ws refuses without the cookie. The 6th bad login in 15 min
         returns 429
         Router: 5 matches and 5 near-misses per intent. The brain counter stays 0 for intents
         1–12
         Resolver: "eye project" → Retina.ai, "retna" → Retina.ai, "sat" with two SAT projects →
         ambiguous




JARVIS — Build Spec for Claude Code




         Unmatched text reaches the fake brain, and its reply shows in the chat


  Phase 2 — Hub, channel and the real brain (R4)
   hub.ts , jarvis-channel with the brain tools, the supervisor's start and screen
  handling for the brain, nightly restart.

         Integration: the fake channel client completes hello → message → reply → browser
         through the real hub
         A wrong hub token is refused, and the attempt is logged
         Screen tests: saved captures of the dev-channel warning, the trust prompt and the
         Remote Control prompt each get the right keys
         Live check (about 3 brain turns): start the real brain. "What's 2+2?" comes back
         through reply . "What's in the news today?" uses WebSearch


  Phase 3 — Project sessions (R6, R7, R11, R13, R14, R24)
  Project add and clone, settings.local.json , worker start, resume and stop, the task
  queue, report , the lifecycle table, and opening PRs through GitHub.

         Fake: a task goes queued → sent → running → done, with summary and branch saved
         Fake: a second task waits for the first. "Stop" sends Escape. A redirect sends Escape,
         then the new task
         Fake: no report within 60 s retries once, then marks "not responding"
         Live check (one small task): add a throwaway jarvis-sandbox repo and send
         "Create HELLO.md with one line." A branch and PR appear, and the session shows in
         your Claude app


  Phase 4 — Approvals and updates (R9, R12, R15)
  Permission relay end to end, the approvals table and cards, router approve and deny, the
  update templates, ntfy.

         Fake: a permission request makes an urgent update. "Yes" sends {request_id,
         behavior: "allow"} exactly once

         With two pending approvals, "yes" asks which one
         With no browser connected for 60 s, done POSTs to ntfy (mocked). progress
         doesn't





JARVIS — Build Spec for Claude Code




         Live check: ask the sandbox to curl example.com , which isn't on the allow list. The
         approval reaches you, and "no" blocks it


  Phase 5 — Voice (R1, R2, R3)
   Listener , Speaker , the orb, the barge-in modes, the thinking chime, the speaking
  queue.

         Unit: the silence timer fires at 1200 ms, or 2000 ms after a filler or joining word. Filler-
         only text is dropped
         Unit: the queue never speaks while userSpeaking or speaking is on, and merges
         queued updates
         Playwright with a mocked SpeechRecognition : transcript → /ws → a router answer is
         spoken in under 1 s
         Your check: on Chrome and on iPhone Safari, R1–R3 pass by ear


  Phase 6 — Usage Guard, cloud and attached sessions (R18–R20, R22, R23)
   statusline.js , usage_samples , the Guard modes with hysteresis, the overnight queue,
  the daily report, check-zero-cost.sh , CloudAdapter , GitHub polling, attached devices,
  routines (optional).

         Feeding statusline JSON fixtures moves the modes Normal → Saver → Essentials →
         Router-only and back, with the 5-point hysteresis
         Missing rate_limits for 30 min puts the Guard in Saver mode and shows the usage
         as "unknown"
         At the reserve line, running tasks get wrap_up and new ones are refused with the
         overnight offer
         Fake cloud: start saves the session ID. A follow-up runs claude -p … --cloud <id> -
         -output-format json , and {ok:false} is spoken as an error
         Live check: bin/statusline.js gets real percentages from the brain session, and
         the chip shows them


  Phase 7 — Install and live smoke test (R16)
  Run install/install.sh and scripts/smoke-live.ts .

          systemctl status jarvis is active, and /healthz is OK over the Tailscale URL

          check-zero-cost.sh passes





JARVIS — Build Spec for Claude Code




         Restart the service in the middle of a task: the supervisor adopts the running tmux
         session, and the task still finishes
          smoke-live.ts sends one task to jarvis-sandbox , waits for done (10 min limit),
         checks for the PR, and prints PASS
         On your phone, on mobile data, laptop off: "What's running?", send a task by voice,
         lock the phone, and get the ntfy notification


  Phase 8 — Optional
  The OpenAI Realtime voice adapter (costs money), a wake word, Telegram as a second
  way in, and per-project model settings.


  Definition of done
  All 24 requirements pass. npm test is green with zero plan usage. The smoke test prints
  PASS. check-zero-cost.sh passes. The README explains how to add a project, change
  Guard thresholds, and attach a laptop.


  13. Troubleshooting, known limits, sources
  Most first-run problems come from Claude Code's startup screens, the browser's speech
  recognition, or missing usage data. Each has a known fix.


  Troubleshooting

     Symptom                          Likely cause                          Fix

     A session never                  The channel didn't load. Events are   Check tmux capture-pane
     reports after a task             then dropped silently                 -t jw-<slug> -p for a
                                                                            stuck screen. Confirm
                                                                             claude mcp list shows
                                                                             jarvis . Confirm the dev-
                                                                            channels flag is in the start
                                                                            command

     Session stuck on a               Screen text changed after a Claude    Add the new capture to
     warning or trust                 Code update                           screens.ts fixtures and
     screen                                                                 update the key rule





JARVIS — Build Spec for Claude Code




     Symptom                          Likely cause                           Fix

     Approvals don't reach            Missing                                Both are required for relay
     you                              claude/channel/permission              (source)
                                      capability, or the session wasn't
                                      started with the channel flag

     Usage chip says                  No Claude response yet in any          Send the brain one question.
     "unknown"                        session, or rate_limits missing        If it's still missing, check
                                      from the statusline JSON               your Claude Code version
                                                                             against the open bug
                                                                             (source)

     Usage jumps without              Your own chats share the same          Expected. The Guard reacts
     JARVIS doing                     limits                                 at its next reading
     anything

     "Remote Control                  An API key is set on the box           Remove
     requires claude.ai                                                      ANTHROPIC_API_KEY
     subscription auth"                                                      everywhere. check-zero-
                                                                             cost.sh finds it

     Mic does nothing on              Opened from the Home Screen            Use a Safari tab (Section 5)
     iPhone

     JARVIS replies to its            Speaker mode is off while using        Switch voice.mode to
     own voice                        speakers                               Speaker, or use headphones

     Cloud follow-up fails            The session is archived or the ID is   --output-format json
                                      wrong                                  returns {ok:false,
                                                                             error} . Archived sessions
                                                                             can't take messages
                                                                             (source)

     Oracle instance                  Over the free shape, or Oracle         Resize to 2 OCPU and 12 GB.
     stopped                          reclaimed it                           Restore from ~/jarvis-
                                                                             backups

     Can't open the URL               Device not on your tailnet, or         Sign in to Tailscale on that
                                      HTTPS certificates not enabled         device. Enable HTTPS in the
                                                                             admin DNS page





JARVIS — Build Spec for Claude Code




  Known limits
         Regular claude.ai chats can't be reached. Cloud sessions are send-only.
         Channels and Remote Control are research previews. Flags and screens may
         change. The supervisor's screen rules are the part most likely to need updating.
         The voice is browser-grade. Replies from the brain take a few seconds, and it doesn't
         work in Firefox.
         Phone voice needs JARVIS open on screen. Updates still arrive through ntfy.
         2–3 project sessions at once on the free box. More need a bigger machine.
         Plan limits are shared and unpublished. Anthropic doesn't give exact numbers, so the
         Guard works from the percentages Claude Code reports.
         Treat everything here as public. Don't put health records or other sensitive data in
         project repos or ntfy messages.


  Sources
         Claude Code: cloud sessions and --cloud · Remote Control · Channels · Channels
         reference · Status line · Install · Routines API
         Usage limits: Claude Help Center · The New Stack on shared weekly limits
         Free hosting and access: Oracle Always Free resources · Oracle free tier changes ·
         Tailscale Serve
         Browser speech: Speech Recognition API support · iOS caveats
         Statusline usage fields: example script · missing-field bug






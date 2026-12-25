import type { TerminalProfile } from './terminal'
/** Single interactive input line, previewed and explicitly enabled in the current shell. */
export function integrationLine(mode: TerminalProfile['prompt'], environment: string) {
  const tag = /^(DEV|PROD|TEST|UAT)$/.test(environment) ? '[' + environment + '] ' : ''
  const color = environment === 'PROD' ? '31' : environment === 'UAT' ? '33' : environment === 'TEST' ? '34' : '32'
  const git =
    mode === 'original'
      ? ':'
      : String.raw`__wb_ref=$(git --no-optional-locks symbolic-ref --quiet --short HEAD 2>/dev/null | LC_ALL=C tr -cd 'A-Za-z0-9._/-'); if [ -n "$__wb_ref" ]; then if [ -n "$(git --no-optional-locks status --porcelain -uno 2>/dev/null | head -1)" ]; then __wb_ref="$__wb_ref*"; fi; __wb_ref="git:($__wb_ref)"; fi; if [ -n "${'$'}{ZSH_VERSION:-}" ]; then psvar[9]="$__wb_ref"; fi`
  const marker = String.raw`printf '\033]133;D;%s\007\033]7;file://%s\007\033]133;A\007' "$__wb_status" "${'$'}{PWD//\%/%25}"`
  const prefix = String.raw`__wb_prompt() { local __wb_status=$?; ${marker}; ${git}; return "$__wb_status"; }`
  const bash =
    mode === 'original'
      ? String.raw`PS1="$PS1"'\[\033]133;B\007\]'`
      : String.raw`PS1='\[\033[${color}m\]${tag}\u@\h\[\033[0;34m\] \w\[\033[35m\] ${'$'}{__wb_ref}\[\033[0m\]${mode === 'double' ? '\\n' : ' '}\$ \[\033]133;B\007\]'`
  const zsh = String.raw`PROMPT='%F{${Number(color) - 30}}${tag}%n@%m%f %F{blue}%~%f%F{magenta} %9v%f${mode === 'double' ? "'$'\\n''" : ' '}%# '`
  const zprompt = mode === 'original' ? String.raw`PROMPT="$PROMPT"$'%{\033]133;B\007%}'` : zsh + String.raw`$'%{\033]133;B\007%}'`
  const colors = String.raw`if [ -z "${'$'}{NO_COLOR+x}" ]; then export CLICOLOR=1; export LSCOLORS="${'$'}{LSCOLORS:-Exgxfxdxcxegedabagacad}"; export LS_COLORS="${'$'}{LS_COLORS:-di=01;34:ln=36:or=31:ex=32:*.zip=33:*.gz=33:*.png=35:*.jpg=35:*.json=33:*.yaml=33:*.yml=33}"; if ! alias ls >/dev/null 2>&1 && ! typeset -f ls >/dev/null 2>&1; then if command ls --color=auto -d . >/dev/null 2>&1; then alias ls='ls --color=auto'; elif [ "$(uname)" = Darwin ]; then alias ls='ls -G'; fi; fi; fi`
  return String.raw` if [ -z "${'$'}{__wb_ready:-}" ] && [ -n "${'$'}{BASH_VERSION:-}${'$'}{ZSH_VERSION:-}" ]; then ${colors}; ${prefix}; if [ -n "${'$'}{ZSH_VERSION:-}" ]; then autoload -Uz add-zsh-hook; add-zsh-hook precmd __wb_prompt; ${zprompt}; else if [[ $(declare -p PROMPT_COMMAND 2>/dev/null) == "declare -a"* ]]; then PROMPT_COMMAND=(__wb_prompt "${'$'}{PROMPT_COMMAND[@]}"); else PROMPT_COMMAND="__wb_prompt${'$'}{PROMPT_COMMAND:+; $PROMPT_COMMAND}"; fi; ${bash}; fi; __wb_ready=1; printf '\033[H\033[2J'; fi`
}

export const powerShellLine = String.raw` if ($PSVersionTable.PSVersion.Major -ge 7 -and -not $global:__wbReady) { $global:__wbReady=$true; $global:__wbOldPrompt=$function:prompt; function global:prompt { $wbStatus=if ($?) {0} else {1}; $esc=[char]27; $bel=[char]7; $uri=([uri]$pwd.Path).AbsoluteUri; "$esc]133;D;$wbStatus$bel$esc]7;$uri$bel$esc]133;A$bel$(& $global:__wbOldPrompt)$esc]133;B$bel" }; if ($PSStyle) { $PSStyle.FileInfo.Directory="$([char]27)[34m"; $PSStyle.FileInfo.Executable="$([char]27)[32m" } }`

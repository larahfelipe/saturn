#!/bin/sh
case " $* " in
  *" -encoders "*)
    echo ' A....D libopus              libopus Opus (codec opus)'
    exit 0
    ;;
esac
exec cat

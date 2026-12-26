use strict;
use POSIX qw(setpgid tcsetpgrp getpgrp);

$SIG{TTOU} = "IGNORE";
my $program = fork // die "fork: $!";
if (!$program) {
    setpgid(0, 0);
    tcsetpgrp(0, getpgrp());
    $SIG{TTOU} = "DEFAULT";
    exec { $ARGV[0] } @ARGV or die "exec: $!";
}
setpgid($program, $program);
$SIG{HUP} = sub { kill("HUP", -$program) };
waitpid($program, 0);
my $signal = $? & 127;
exit($? >> 8) if !$signal;
$SIG{HUP} = "DEFAULT";
kill($signal, $$);
sleep(5);
exit(128 + $signal);

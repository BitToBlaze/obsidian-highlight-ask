// proper-lockfile registers a process-wide cleanup as soon as it is imported.
// Desktop owns cleanup per active write instead (see lockDesktopNote).
module.exports = () => () => undefined;

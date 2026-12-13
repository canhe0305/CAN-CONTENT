use can_content::command;
use std::ffi::OsString;

pub(crate) fn cli(mut args: impl Iterator<Item = OsString>) -> i32 {
    let operation = args
        .next()
        .and_then(|arg| arg.into_string().ok())
        .unwrap_or_default();
    if operation == "slides" {
        return crate::slides::cli(args);
    }
    if matches!(operation.as_str(), "-h" | "--help" | "help") {
        println!("{}\n{}", command::HELP, crate::slides::HELP);
        return 0;
    }
    let (code, result) = command::reply(&operation, command::run(&operation, args));
    println!("{result}");
    code
}

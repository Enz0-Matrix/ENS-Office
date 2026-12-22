// SPDX-License-Identifier: AGPL-3.0-or-later
//! Запуск программы из макроса (`Shell`, ADR-039). Только в ENS-Table. Разрешение пользователя и политику
//! проверяет интерфейс: он показывает ту же строку, что приходит сюда. Системная оболочка (`cmd`, `sh`)
//! не вызывается: `|`, `&`, `>` остаются обычными знаками в аргументах.

use std::path::Path;
use std::process::{Command, Stdio};

const MAX_LEN: usize = 8000;

/// Невидимые знаки и смена направления письма: с ними строка на экране не та, что выполняется.
fn hidden(c: char) -> bool {
    c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')
}

/// Делит строку на программу и аргументы: пробелы разделяют, двойные кавычки объединяют.
/// Обратная косая черта ничего не значит, чтобы пути Windows читались как есть.
fn split(line: &str) -> Result<Vec<String>, String> {
    if line.len() > MAX_LEN || line.chars().any(hidden) {
        return Err("в команде недопустимые знаки или она слишком длинная".to_string());
    }
    let mut out = Vec::new();
    let mut word = String::new();
    let (mut quoted, mut started) = (false, false);
    for c in line.chars() {
        match c {
            '"' => {
                quoted = !quoted;
                started = true;
            }
            ' ' if !quoted => {
                if started {
                    out.push(std::mem::take(&mut word));
                    started = false;
                }
            }
            c => {
                word.push(c);
                started = true;
            }
        }
    }
    if quoted {
        return Err("в команде не закрыта кавычка".to_string());
    }
    if started {
        out.push(word);
    }
    Ok(out)
}

/// Команда оболочки: запустить программу и не ждать её. Возвращает номер процесса.
#[cfg_attr(feature = "tauri-shell", tauri::command)]
pub fn run_program(command: String) -> Result<u32, String> {
    let words = split(&command)?;
    let Some((program, args)) = words.split_first().filter(|(p, _)| !p.is_empty()) else {
        return Err("пустая команда".to_string());
    };
    // Относительный путь зависел бы от случайной текущей папки; имя без пути ищется в PATH.
    if program.contains(['/', '\\']) && !Path::new(program).is_absolute() {
        return Err("нужен полный путь к программе или только её имя".to_string());
    }
    let mut child = Command::new(program)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Не удалось запустить «{program}»: {e}"))?;
    let pid = child.id();
    // Дождаться конца в стороне, чтобы не оставлять завершившиеся процессы.
    std::thread::spawn(move || child.wait());
    Ok(pid)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_like_a_command_line() {
        assert_eq!(split(r#""C:\Program Files\a.exe"  /x "два слова" a"b c"d """#).unwrap(), [r"C:\Program Files\a.exe", "/x", "два слова", "ab cd", ""]);
        assert_eq!(split("echo a|b > c").unwrap(), ["echo", "a|b", ">", "c"]);
        assert!(split("\"a").is_err());
        assert!(split("a\nb").is_err());
        assert!(split("calc \u{202e}txt.exe").is_err());
    }

    #[test]
    fn refuses_bad_programs() {
        assert!(run_program("".into()).is_err());
        assert!(run_program("\"\" x".into()).is_err());
        assert!(run_program("./a".into()).is_err());
        assert!(run_program("нет-такой-программы-ens".into()).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn starts_a_program() {
        assert!(run_program("true".into()).unwrap() > 0);
    }
}

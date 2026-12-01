//! ENS-Office: progress of reading a big xlsx. The sheet XML is streamed; a reader that counts what it has given out
//! tells how far through the sheet it is. The report goes to a callback set for the thread (`set_progress`), so that
//! the parser's signatures stay as they are. Nothing is reported while no callback is set.

use std::cell::{Cell, RefCell};
use std::io::Read;

/// How far the sheet has come, every this many bytes of its XML.
const STEP: u64 = 4 << 20;

type Callback = Box<dyn FnMut(usize, usize, f64)>;

thread_local! {
    static CALLBACK: RefCell<Option<Callback>> = const { RefCell::new(None) };
    static SHEET: Cell<(usize, usize)> = const { Cell::new((0, 1)) };
}

/// Sets (or clears) the progress callback of this thread: `(sheet, sheet count, fraction of that sheet 0..1)`.
pub fn set_progress(callback: Option<Callback>) {
    CALLBACK.with(|c| *c.borrow_mut() = callback);
}

/// The sheet about to be read is number `index` of `count`.
pub(super) fn begin_sheet(index: usize, count: usize) {
    SHEET.with(|s| s.set((index, count.max(1))));
    report(0.0);
}

fn report(fraction: f64) {
    let (sheet, count) = SHEET.with(Cell::get);
    CALLBACK.with(|c| {
        if let Some(cb) = c.borrow_mut().as_mut() {
            cb(sheet, count, fraction.clamp(0.0, 1.0));
        }
    });
}

/// Counts what is read through it and reports now and then.
pub(super) struct Counting<R> {
    inner: R,
    total: u64,
    read: u64,
    next: u64,
}

impl<R> Counting<R> {
    pub(super) fn new(inner: R, total: u64) -> Self {
        Counting { inner, total: total.max(1), read: 0, next: STEP }
    }
}

impl<R: Read> Read for Counting<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        let n = self.inner.read(buf)?;
        self.read += n as u64;
        if self.read >= self.next {
            self.next = self.read + STEP;
            report(self.read as f64 / self.total as f64);
        }
        Ok(n)
    }
}

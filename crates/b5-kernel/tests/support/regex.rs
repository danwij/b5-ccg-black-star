//! A small backtracking matcher for the ECMAScript regex subset the case files use, so `$matches`,
//! `matches`, `notMatches` and `throws` patterns run without a regex crate. Supported: literals, `.`,
//! classes (ranges, negation, `\d\w\s` and their negations), `^ $ \b \B`, capturing / non-capturing groups,
//! `(?= )` / `(?! )`, back references, `| * + ? {m,n}` (greedy and lazy), flags `i` and `s`.
//! shortcut: matches chars, not UTF-16 code units (no `u` flag); a pattern relying on surrogate halves would differ.

pub struct Regex {
    node: Node,
    groups: usize,
    ignore_case: bool,
    dot_all: bool,
}

enum Node {
    Char(char),
    Any,
    Class(Vec<ClassItem>, bool),
    Start,
    End,
    WordBoundary(bool),
    Group(Box<Node>, Option<usize>),
    Look(Box<Node>, bool),
    Backref(usize),
    Alt(Vec<Node>),
    Concat(Vec<Node>),
    Repeat(Box<Node>, usize, Option<usize>, bool),
}

enum ClassItem {
    Range(char, char),
    Digit(bool),
    Word(bool),
    Space(bool),
}

type Caps = Vec<Option<(usize, usize)>>;

struct Parser {
    chars: Vec<char>,
    at: usize,
    groups: usize,
}

impl Parser {
    fn peek(&self) -> Option<char> {
        self.chars.get(self.at).copied()
    }

    fn next(&mut self) -> Option<char> {
        let ch = self.peek();
        self.at += 1;
        ch
    }

    fn eat(&mut self, text: &str) -> bool {
        let found = text.chars().enumerate().all(|(offset, ch)| self.chars.get(self.at + offset) == Some(&ch));
        if found {
            self.at += text.chars().count();
        }
        found
    }

    fn alternation(&mut self) -> Result<Node, String> {
        let mut options = vec![self.concat()?];
        while self.peek() == Some('|') {
            self.at += 1;
            options.push(self.concat()?);
        }
        Ok(if options.len() == 1 { options.remove(0) } else { Node::Alt(options) })
    }

    fn concat(&mut self) -> Result<Node, String> {
        let mut items = Vec::new();
        while let Some(ch) = self.peek() {
            if ch == '|' || ch == ')' {
                break;
            }
            let atom = self.atom()?;
            items.push(self.quantified(atom)?);
        }
        Ok(Node::Concat(items))
    }

    fn number(&mut self) -> Option<usize> {
        let start = self.at;
        while self.peek().is_some_and(|ch| ch.is_ascii_digit()) {
            self.at += 1;
        }
        self.chars.get(start..self.at)?.iter().collect::<String>().parse().ok()
    }

    fn quantified(&mut self, atom: Node) -> Result<Node, String> {
        let (min, max) = match self.peek() {
            Some('*') => { self.at += 1; (0, None) }
            Some('+') => { self.at += 1; (1, None) }
            Some('?') => { self.at += 1; (0, Some(1)) }
            Some('{') => {
                let start = self.at;
                self.at += 1;
                let bounds = self.number().and_then(|min| {
                    if self.eat("}") {
                        Some((min, Some(min)))
                    } else if self.eat(",}") {
                        Some((min, None))
                    } else if self.eat(",") {
                        let max = self.number()?;
                        self.eat("}").then_some((min, Some(max)))
                    } else {
                        None
                    }
                });
                match bounds {
                    Some(bounds) => bounds,
                    // Annex B: a `{` that starts no quantifier is a literal.
                    None => {
                        self.at = start;
                        return Ok(atom);
                    }
                }
            }
            _ => return Ok(atom),
        };
        let lazy = self.eat("?");
        Ok(Node::Repeat(Box::new(atom), min, max, lazy))
    }

    fn atom(&mut self) -> Result<Node, String> {
        let ch = self.next().ok_or("unexpected end of pattern")?;
        Ok(match ch {
            '^' => Node::Start,
            '$' => Node::End,
            '.' => Node::Any,
            '(' => {
                let node = if self.eat("?:") {
                    Node::Group(Box::new(self.alternation()?), None)
                } else if self.eat("?=") {
                    Node::Look(Box::new(self.alternation()?), false)
                } else if self.eat("?!") {
                    Node::Look(Box::new(self.alternation()?), true)
                } else {
                    self.groups += 1;
                    let index = self.groups;
                    Node::Group(Box::new(self.alternation()?), Some(index))
                };
                if !self.eat(")") {
                    return Err("unclosed group".into());
                }
                node
            }
            '[' => self.class()?,
            '\\' => {
                let escaped = self.next().ok_or("trailing backslash")?;
                match escaped {
                    'b' => Node::WordBoundary(false),
                    'B' => Node::WordBoundary(true),
                    '1'..='9' => {
                        self.at -= 1;
                        Node::Backref(self.number().ok_or("bad back reference")?)
                    }
                    _ => match class_escape(escaped) {
                        Some(item) => Node::Class(vec![item], false),
                        None => Node::Char(char_escape(escaped)),
                    },
                }
            }
            '*' | '+' | '?' => return Err(format!("nothing to repeat at {}", self.at)),
            other => Node::Char(other),
        })
    }

    fn class(&mut self) -> Result<Node, String> {
        let negated = self.eat("^");
        let mut items = Vec::new();
        loop {
            let ch = self.next().ok_or("unclosed class")?;
            if ch == ']' {
                break;
            }
            let low = if ch == '\\' {
                let escaped = self.next().ok_or("trailing backslash")?;
                if let Some(item) = class_escape(escaped) {
                    items.push(item);
                    continue;
                }
                if escaped == 'b' { '\u{8}' } else { char_escape(escaped) }
            } else {
                ch
            };
            let high = if self.peek() == Some('-') && self.chars.get(self.at + 1).is_some_and(|next| *next != ']') {
                self.at += 1;
                match self.next().ok_or("unclosed class")? {
                    '\\' => char_escape(self.next().ok_or("trailing backslash")?),
                    other => other,
                }
            } else {
                low
            };
            items.push(ClassItem::Range(low, high));
        }
        Ok(Node::Class(items, negated))
    }
}

fn class_escape(ch: char) -> Option<ClassItem> {
    Some(match ch {
        'd' => ClassItem::Digit(false),
        'D' => ClassItem::Digit(true),
        'w' => ClassItem::Word(false),
        'W' => ClassItem::Word(true),
        's' => ClassItem::Space(false),
        'S' => ClassItem::Space(true),
        _ => return None,
    })
}

fn char_escape(ch: char) -> char {
    match ch {
        'n' => '\n',
        'r' => '\r',
        't' => '\t',
        'f' => '\u{c}',
        'v' => '\u{b}',
        '0' => '\0',
        other => other,
    }
}

fn is_word(ch: char) -> bool {
    ch.is_ascii_alphanumeric() || ch == '_'
}

fn is_space(ch: char) -> bool {
    ch.is_whitespace() || ch == '\u{feff}'
}

fn fold(ch: char) -> char {
    let mut upper = ch.to_uppercase();
    match (upper.next(), upper.next()) {
        (Some(single), None) => single,
        _ => ch,
    }
}

impl Regex {
    pub fn new(pattern: &str, flags: &str) -> Result<Self, String> {
        let mut parser = Parser { chars: pattern.chars().collect(), at: 0, groups: 0 };
        let node = parser.alternation()?;
        if parser.at < parser.chars.len() {
            return Err(format!("unmatched ) in /{pattern}/"));
        }
        Ok(Self { node, groups: parser.groups, ignore_case: flags.contains('i'), dot_all: flags.contains('s') })
    }

    /// `RegExp.prototype.test`: a match anywhere in `text`.
    pub fn test(&self, text: &str) -> bool {
        let text: Vec<char> = text.chars().collect();
        (0..=text.len()).any(|start| {
            let mut caps = vec![None; self.groups + 1];
            self.at(&self.node, &text, start, &mut caps, &mut |_, _| true)
        })
    }

    fn same(&self, left: char, right: char) -> bool {
        left == right || (self.ignore_case && fold(left) == fold(right))
    }

    fn single(&self, node: &Node, ch: char) -> Option<bool> {
        Some(match node {
            Node::Char(expected) => self.same(ch, *expected),
            Node::Any => self.dot_all || !matches!(ch, '\n' | '\r' | '\u{2028}' | '\u{2029}'),
            Node::Class(items, negated) => {
                let hit = |ch: char| items.iter().any(|item| match item {
                    ClassItem::Range(low, high) => (*low..=*high).contains(&ch),
                    ClassItem::Digit(negated) => ch.is_ascii_digit() != *negated,
                    ClassItem::Word(negated) => is_word(ch) != *negated,
                    ClassItem::Space(negated) => is_space(ch) != *negated,
                });
                let found = hit(ch) || (self.ignore_case && (hit(fold(ch)) || ch.to_lowercase().any(hit)));
                found != *negated
            }
            Node::Start | Node::End | Node::WordBoundary(_) | Node::Group(..) | Node::Look(..) | Node::Backref(_)
            | Node::Alt(_) | Node::Concat(_) | Node::Repeat(..) => return None,
        })
    }

    fn at(&self, node: &Node, text: &[char], pos: usize, caps: &mut Caps, next: &mut dyn FnMut(usize, &mut Caps) -> bool) -> bool {
        if let Some(hit) = text.get(pos).and_then(|ch| self.single(node, *ch)) {
            return hit && next(pos + 1, caps);
        }
        match node {
            Node::Char(_) | Node::Any | Node::Class(..) => false,
            Node::Start => pos == 0 && next(pos, caps),
            Node::End => pos == text.len() && next(pos, caps),
            Node::WordBoundary(negated) => {
                let before = pos.checked_sub(1).and_then(|index| text.get(index)).is_some_and(|ch| is_word(*ch));
                let after = text.get(pos).is_some_and(|ch| is_word(*ch));
                ((before != after) != *negated) && next(pos, caps)
            }
            Node::Group(inner, index) => self.at(inner, text, pos, caps, &mut |end, caps: &mut Caps| {
                let Some(index) = index else { return next(end, caps) };
                let Some(slot) = caps.get_mut(*index) else { return false };
                let old = slot.replace((pos, end));
                if next(end, caps) {
                    return true;
                }
                if let Some(slot) = caps.get_mut(*index) {
                    *slot = old;
                }
                false
            }),
            Node::Look(inner, negated) => {
                let mut inside = caps.clone();
                let hit = self.at(inner, text, pos, &mut inside, &mut |_, _| true);
                if *negated {
                    !hit && next(pos, caps)
                } else if hit {
                    *caps = inside;
                    next(pos, caps)
                } else {
                    false
                }
            }
            Node::Backref(index) => {
                let Some(captured) = caps.get(*index).copied().flatten().and_then(|(start, end)| text.get(start..end)) else {
                    return next(pos, caps);
                };
                let captured = captured.to_vec();
                let fits = captured.iter().enumerate()
                    .all(|(offset, ch)| text.get(pos + offset).is_some_and(|got| self.same(*got, *ch)));
                fits && next(pos + captured.len(), caps)
            }
            Node::Alt(options) => options.iter().any(|option| self.at(option, text, pos, caps, next)),
            Node::Concat(items) => self.sequence(items, text, pos, caps, next),
            Node::Repeat(inner, min, max, lazy) => {
                if !*lazy && matches!(**inner, Node::Char(_) | Node::Any | Node::Class(..)) {
                    // A greedy single-character repeat: count the run, then back off, without deep recursion.
                    let limit = max.unwrap_or(usize::MAX);
                    let mut run = 0;
                    while run < limit && text.get(pos + run).and_then(|ch| self.single(inner, *ch)) == Some(true) {
                        run += 1;
                    }
                    return (*min..=run).rev().any(|count| next(pos + count, caps));
                }
                self.repeat(inner, *min, *max, *lazy, 0, text, pos, caps, next)
            }
        }
    }

    fn sequence(&self, items: &[Node], text: &[char], pos: usize, caps: &mut Caps, next: &mut dyn FnMut(usize, &mut Caps) -> bool) -> bool {
        match items.split_first() {
            None => next(pos, caps),
            Some((first, rest)) => self.at(first, text, pos, caps, &mut |end, caps: &mut Caps| self.sequence(rest, text, end, caps, next)),
        }
    }

    #[expect(clippy::too_many_arguments, reason = "the repeat state travels with the continuation")]
    fn repeat(&self, inner: &Node, min: usize, max: Option<usize>, lazy: bool, count: usize, text: &[char], pos: usize, caps: &mut Caps, next: &mut dyn FnMut(usize, &mut Caps) -> bool) -> bool {
        let more = |caps: &mut Caps, next: &mut dyn FnMut(usize, &mut Caps) -> bool| {
            max.is_none_or(|max| count < max)
                && self.at(inner, text, pos, caps, &mut |end, caps: &mut Caps| {
                    // An empty iteration past the minimum ends the loop, as in ECMAScript.
                    !(end == pos && count >= min) && self.repeat(inner, min, max, lazy, count + 1, text, end, caps, next)
                })
        };
        if count < min {
            return more(caps, next);
        }
        if lazy { next(pos, caps) || more(caps, next) } else { more(caps, next) || next(pos, caps) }
    }
}

#[test]
fn case_file_patterns() -> Result<(), String> {
    let check = |pattern: &str, flags: &str, text: &str| Regex::new(pattern, flags).map(|regex| regex.test(text));
    assert!(check(r"[\s\S]+", "", "x")?);
    assert!(!check(r"[\s\S]+", "", "")?);
    assert!(check(r"^(?![\s\S]*G['’]Quan)[\s\S]*$", "", "Delenn")?);
    assert!(!check(r"^(?![\s\S]*G['’]Quan)[\s\S]*$", "", "G’Quan text")?);
    assert!(check(r"\bMedia\b", "", "The Media lie")?);
    assert!(!check(r"\bMedia\b", "", "Medias")?);
    assert!(check(r#"^\[false,\[(?!(?:.*,)?"Ranger\.?"(?:,|\])).*\]\]$"#, "i", r#"[false,["Human","Minbari"]]"#)?);
    assert!(!check(r#"^\[false,\[(?!(?:.*,)?"Ranger\.?"(?:,|\])).*\]\]$"#, "i", r#"[false,["Human","ranger."]]"#)?);
    assert!(check(r#"^(?!.*wife of londo)\{"traits":\[.*\],"before":([0-9]+),"after":\1\}$"#, "i", r#"{"traits":[],"before":3,"after":3}"#)?);
    assert!(!check(r#"^(?!.*wife of londo)\{"traits":\[.*\],"before":([0-9]+),"after":\1\}$"#, "i", r#"{"traits":[],"before":3,"after":34}"#)?);
    assert!(check(r"[^.]{0,3}x", "", "abx")?);
    assert!(!check(r"^a.{0,2}x$", "", "abcdx")?);
    assert!(check(r"^(?:innerCircle|support)$", "", "support")?);
    assert!(check(r"Ambassador['’]s Assistant", "i", "ambassador’s assistant")?);
    assert!(check(r"a.c", "s", "a\nc")? && !check(r"a.c", "", "a\nc")?);
    assert!(check(r"^a+?b$", "", "aaab")?);
    assert!(check(r"(a|)*b", "", "b")?);
    Ok(())
}

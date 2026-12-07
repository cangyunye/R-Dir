//! XML 树形预览（v0.57）：只读解析本地 XML，返回可渲染的节点树。
//!
//! 与 sheet_preview 同一条只读预览链路：仅本地绝对路径；大小/编码/二进制守卫复用
//! `text_diff::read_local_text_display`（UTF-8 / UTF-16 / GBK 自动识别，8MB 上限）。
//! 解析用 quick-xml 流式事件（已在 calamine/plist 的依赖树里，直接声明不新增 crate），
//! 不做 DTD 实体展开、不访问网络。
//!
//! 输出是「部分树」：畸形 XML 也返回已解析节点 + issue，前端据此显示错误提示与源码入口；
//! 节点/深度/属性/文本都有上限，超限只标 truncated，不报错。
//! 属性返回 `{name,value}` 保序；text 只保直接文本（混合内容拼成一段），前端按 26px 行渲染。

use quick_xml::events::{BytesStart, Event};
use quick_xml::Reader;
use serde::Serialize;
use std::path::Path;

use crate::text_diff::{read_local_text_display, MAX_TEXT_BYTES};

/// 节点数上限：前端画板按 20,000 文案展示；超过后只返回已解析前缀。
const MAX_NODES: usize = 20_000;
/// 最大嵌套深度（防御递归序列化 / 前端递归；真实配置通常 <20）。
const MAX_DEPTH: usize = 128;
/// 单个元素属性数上限（Android layout 通常 <20；异常生成文件不无限膨胀）。
const MAX_ATTRS: usize = 64;
/// 单个属性值字符上限
const MAX_ATTR_VALUE_CHARS: usize = 1024;
/// 单个元素直接文本字符上限
const MAX_TEXT_CHARS: usize = 2048;

/// 节点属性：保序、保留命名空间前缀；值做实体反转义。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XmlAttr {
    pub name: String,
    pub value: String,
}

fn is_false(value: &bool) -> bool {
    !*value
}

/// 预览节点：tag / attrs / text / children / line。
/// `truncated=true` 表示该节点的属性、文本或子树至少有一处被上限截断。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XmlNode {
    pub tag: String,
    pub attrs: Vec<XmlAttr>,
    pub text: String,
    pub children: Vec<XmlNode>,
    /// 1 起；只给元素起止行，方便「在源码中查看」定位。
    pub line: u32,
    #[serde(default, skip_serializing_if = "is_false")]
    pub truncated: bool,
}

/// 解析/读取问题。kind 供前端选择回退：parse = 部分树 + 行号；binary = 二进制回退；
/// tooLarge = 超过文本预览上限；io = 其他读取失败。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XmlIssue {
    /// parse | binary | tooLarge | io
    pub kind: String,
    pub line: Option<u32>,
    pub message: String,
}

/// XML 预览结果：root 可能为 None（二进制 / 非 XML / 读取失败）。
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XmlOutline {
    pub root: Option<XmlNode>,
    pub node_count: usize,
    /// 节点 / 深度 / 属性 / 文本任一被上限截断
    pub truncated: bool,
    /// 读取层实际采用的解码（UTF-8 / UTF-16LE / GBK …）
    pub encoding: String,
    /// 解码有替换符（近似字符）
    pub lossy: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub issue: Option<XmlIssue>,
}

/// 字节偏移 → 1 起行号。调用方预计算每行首字节偏移。
fn line_at(pos: usize, line_starts: &[usize]) -> u32 {
    match line_starts.partition_point(|start| *start <= pos) {
        0 => 1,
        n => n as u32,
    }
}

fn line_starts(text: &str) -> Vec<usize> {
    let mut starts = vec![0usize];
    for (index, byte) in text.bytes().enumerate() {
        if byte == b'\n' {
            starts.push(index + 1);
        }
    }
    starts
}

fn cap_chars(value: &str, max: usize) -> (String, bool) {
    if value.chars().count() <= max {
        return (value.to_string(), false);
    }
    (value.chars().take(max).collect(), true)
}

fn append_capped(target: &mut String, extra: &str, truncated: &mut bool) {
    if extra.is_empty() {
        return;
    }
    if target.chars().count() >= MAX_TEXT_CHARS {
        *truncated = true;
        return;
    }
    let remaining = MAX_TEXT_CHARS - target.chars().count();
    let count = extra.chars().count();
    if count > remaining {
        target.extend(extra.chars().take(remaining));
        *truncated = true;
    } else {
        target.push_str(extra);
    }
}

fn start_node(start: &BytesStart<'_>, line: u32) -> XmlNode {
    let tag = start.name().as_ref().to_string();
    let mut attrs = Vec::new();
    let mut truncated = false;
    for attribute in start.attributes().with_checks(false) {
        let Ok(attribute) = attribute else {
            truncated = true;
            continue;
        };
        if attrs.len() >= MAX_ATTRS {
            truncated = true;
            break;
        }
        let name = attribute.key.as_ref().to_string();
        let raw_value = attribute
            .normalized_value(quick_xml::XmlVersion::Implicit1_0)
            .map(|value| value.into_owned())
            .unwrap_or_else(|_| attribute.value.to_string());
        let (value, value_truncated) = cap_chars(&raw_value, MAX_ATTR_VALUE_CHARS);
        truncated |= value_truncated;
        attrs.push(XmlAttr { name, value });
    }
    XmlNode {
        tag,
        attrs,
        text: String::new(),
        children: Vec::new(),
        line,
        truncated,
    }
}

/// 预览只展示一段直接文本：折叠连续空白并去掉首尾空白（与原型 toNode 一致）。
/// 否则容器元素之间的缩进换行会被当成叶子文本，树上出现一串空白引号。
fn normalize_text(node: &mut XmlNode) {
    node.text = node.text.split_whitespace().collect::<Vec<_>>().join(" ");
}

fn attach(mut node: XmlNode, stack: &mut Vec<XmlNode>, roots: &mut Vec<XmlNode>) {
    normalize_text(&mut node);
    if let Some(parent) = stack.last_mut() {
        parent.children.push(node);
    } else {
        roots.push(node);
    }
}

fn finalize(stack: &mut Vec<XmlNode>, roots: &mut Vec<XmlNode>) {
    while let Some(mut node) = stack.pop() {
        node.truncated = true;
        attach(node, stack, roots);
    }
}

fn parse_text(text: &str) -> (Option<XmlNode>, usize, bool, Option<XmlIssue>, u32) {
    let starts = line_starts(text);
    let mut reader = Reader::from_str(text);
    // 保留原始文本，trim 由前端做（叶子片段需要判断空白）。
    reader.config_mut().trim_text(false);

    let mut stack: Vec<XmlNode> = Vec::new();
    let mut roots: Vec<XmlNode> = Vec::new();
    let mut node_count = 0usize;
    let mut truncated = false;
    let mut issue: Option<XmlIssue> = None;
    let mut skip_depth = 0usize;
    let last_line = starts.len() as u32;

    loop {
        let pos = reader.buffer_position() as usize;
        match reader.read_event() {
            Ok(Event::Start(start)) => {
                if skip_depth > 0 {
                    skip_depth += 1;
                    continue;
                }
                if stack.len() >= MAX_DEPTH {
                    truncated = true;
                    skip_depth = 1;
                    continue;
                }
                if node_count >= MAX_NODES {
                    truncated = true;
                    break;
                }
                node_count += 1;
                stack.push(start_node(&start, line_at(pos, &starts)));
            }
            Ok(Event::Empty(start)) => {
                if skip_depth > 0 {
                    continue;
                }
                if stack.len() >= MAX_DEPTH {
                    truncated = true;
                    continue;
                }
                if node_count >= MAX_NODES {
                    truncated = true;
                    break;
                }
                node_count += 1;
                let node = start_node(&start, line_at(pos, &starts));
                attach(node, &mut stack, &mut roots);
            }
            Ok(Event::End(_)) => {
                if skip_depth > 0 {
                    skip_depth -= 1;
                    continue;
                }
                if let Some(node) = stack.pop() {
                    attach(node, &mut stack, &mut roots);
                }
            }
            Ok(Event::Text(text_event)) => {
                if skip_depth > 0 {
                    continue;
                }
                let Some(current) = stack.last_mut() else {
                    continue;
                };
                let raw = text_event.as_ref().to_string();
                let value = quick_xml::escape::unescape(&raw)
                    .map(|value| value.into_owned())
                    .unwrap_or(raw);
                append_capped(&mut current.text, &value, &mut current.truncated);
            }
            Ok(Event::CData(cdata)) => {
                if skip_depth > 0 {
                    continue;
                }
                let Some(current) = stack.last_mut() else {
                    continue;
                };
                append_capped(&mut current.text, cdata.as_ref(), &mut current.truncated);
            }
            Ok(Event::GeneralRef(reference)) => {
                if skip_depth > 0 {
                    continue;
                }
                let Some(current) = stack.last_mut() else {
                    continue;
                };
                let name = reference.as_ref();
                if let Ok(Some(character)) = reference.resolve_char_ref() {
                    let mut buffer = [0u8; 4];
                    append_capped(
                        &mut current.text,
                        character.encode_utf8(&mut buffer),
                        &mut current.truncated,
                    );
                    continue;
                }
                let replacement = match name {
                    "amp" => "&",
                    "lt" => "<",
                    "gt" => ">",
                    "apos" => "'",
                    "quot" => "\"",
                    _ => "",
                };
                if replacement.is_empty() {
                    // 未知实体不展开（不处理 DTD），保留原文，避免实体膨胀。
                    append_capped(
                        &mut current.text,
                        &format!("&{name};"),
                        &mut current.truncated,
                    );
                } else {
                    append_capped(&mut current.text, replacement, &mut current.truncated);
                }
            }
            Ok(Event::Eof) => break,
            Ok(Event::Comment(_))
            | Ok(Event::Decl(_))
            | Ok(Event::PI(_))
            | Ok(Event::DocType(_)) => {}
            Err(error) => {
                issue = Some(XmlIssue {
                    kind: "parse".into(),
                    line: Some(line_at(reader.buffer_position() as usize, &starts)),
                    message: error.to_string(),
                });
                break;
            }
        }
    }

    // 未闭合（畸形 / 节点上限 / 深度上限）也给出已解析部分。
    if !stack.is_empty() {
        truncated = true;
        if issue.is_none() {
            issue = Some(XmlIssue {
                kind: "parse".into(),
                line: Some(last_line),
                message: "XML 提前结束（缺少闭合标签）".into(),
            });
        }
        finalize(&mut stack, &mut roots);
    }

    let root = roots.into_iter().next();
    if root.is_none() && issue.is_none() {
        issue = Some(XmlIssue {
            kind: "parse".into(),
            line: Some(1),
            message: "没有找到元素节点".into(),
        });
    }

    (root, node_count, truncated, issue, last_line)
}

fn issue_outline(kind: &str, message: String, encoding: &str) -> XmlOutline {
    XmlOutline {
        root: None,
        node_count: 0,
        truncated: false,
        encoding: encoding.to_string(),
        lossy: false,
        issue: Some(XmlIssue {
            kind: kind.to_string(),
            line: None,
            message,
        }),
    }
}

fn xml_outline_blocking(path: String) -> Result<Option<XmlOutline>, String> {
    let file = Path::new(&path);
    if !file.is_absolute() {
        return Ok(None);
    }
    let text = match read_local_text_display(file) {
        Ok(text) => text,
        Err(error) if error.starts_with(crate::text_diff::NOT_TEXT_ERR_PREFIX) => {
            return Ok(Some(issue_outline(
                "binary",
                error
                    .split_once('|')
                    .map(|(_, detail)| detail.to_string())
                    .unwrap_or(error),
                "二进制",
            )));
        }
        Err(error) if error.contains("超过") => {
            return Ok(Some(issue_outline("tooLarge", error, "UTF-8")));
        }
        Err(error) => {
            return Ok(Some(issue_outline("io", error, "UTF-8")));
        }
    };
    if text.bytes > MAX_TEXT_BYTES {
        return Ok(Some(issue_outline(
            "tooLarge",
            format!("XML 超过 {}MB 上限", MAX_TEXT_BYTES >> 20),
            text.encoding,
        )));
    }

    let (root, node_count, truncated, mut issue, _last_line) = parse_text(&text.text);
    // 有根节点但解析中断：保留部分树 + issue；没有根节点时 issue 仍返回给前端做错误态。
    if root.is_none() && issue.is_none() {
        issue = Some(XmlIssue {
            kind: "parse".into(),
            line: Some(1),
            message: "没有找到元素节点".into(),
        });
    }
    Ok(Some(XmlOutline {
        root,
        node_count,
        truncated,
        encoding: text.encoding.to_string(),
        lossy: text.lossy,
        issue,
    }))
}

/// XML 树形预览（v0.57）：仅本地绝对路径；失败/二进制/超大返回带 issue 的结果，
/// 非本地路径返回 None（前端回退文本/信息卡）。
#[tauri::command]
pub async fn xml_outline(path: String) -> Result<Option<XmlOutline>, String> {
    tauri::async_runtime::spawn_blocking(move || xml_outline_blocking(path))
        .await
        .map_err(|error| format!("XML 解析任务失败: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write as _;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static NEXT: AtomicUsize = AtomicUsize::new(0);

    fn temp_file(name: &str, bytes: &[u8]) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("rdir-xml-preview-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(name);
        let mut file = std::fs::File::create(&path).unwrap();
        file.write_all(bytes).unwrap();
        path
    }

    fn parse_ok(source: &str) -> XmlOutline {
        let path = temp_file(
            &format!("a-{}.xml", NEXT.fetch_add(1, Ordering::Relaxed)),
            source.as_bytes(),
        );
        let outline = xml_outline_blocking(path.to_string_lossy().to_string())
            .unwrap()
            .unwrap();
        assert!(
            outline.issue.is_none(),
            "unexpected issue: {:?}",
            outline.issue
        );
        outline
    }

    #[test]
    fn nested_elements_attributes_and_text() {
        let outline = parse_ok(
            r#"<?xml version="1.0"?>
<manifest package="com.example" xmlns:android="http://schemas.android.com/apk/res/android">
  <application android:name=".App">
    <activity android:name=".MainActivity" android:exported="true">
      <intent-filter><action android:name="android.intent.action.MAIN"/></intent-filter>
    </activity>
  </application>
</manifest>"#,
        );
        let root = outline.root.expect("root");
        assert_eq!(root.tag, "manifest");
        assert_eq!(root.line, 2);
        assert_eq!(
            root.attrs[0],
            XmlAttr {
                name: "package".into(),
                value: "com.example".into()
            }
        );
        assert_eq!(root.children[0].tag, "application");
        assert_eq!(root.children[0].children[0].tag, "activity");
        assert_eq!(root.children[0].children[0].line, 4);
        assert_eq!(outline.node_count, 5);
        assert_eq!(outline.encoding, "UTF-8");
    }

    #[test]
    fn text_and_cdata_and_entities() {
        let outline = parse_ok("<root><a>Tom &amp; Jerry</a><b><![CDATA[x < y]]></b></root>");
        let root = outline.root.unwrap();
        assert_eq!(root.children[0].text, "Tom & Jerry");
        assert_eq!(root.children[1].text, "x < y");
    }

    #[test]
    fn self_closing_and_empty_text() {
        let outline = parse_ok("<root><a x=\"1\"/><b></b></root>");
        let root = outline.root.unwrap();
        assert_eq!(root.children[0].tag, "a");
        assert_eq!(root.children[0].attrs[0].value, "1");
        assert_eq!(root.children[1].text, "");
    }

    #[test]
    fn container_whitespace_is_trimmed() {
        let outline =
            parse_ok("<root>\n  <a>  hello   world  </a>\n  <b>\n    <c/>\n  </b>\n</root>");
        let root = outline.root.unwrap();
        assert_eq!(root.text, "");
        assert_eq!(root.children[0].text, "hello world");
        assert_eq!(root.children[1].text, "");
    }

    #[test]
    fn malformed_returns_partial_tree_and_issue() {
        let path = temp_file(
            &format!("broken-{}.xml", NEXT.fetch_add(1, Ordering::Relaxed)),
            b"<root><a><b></a></root>",
        );
        let outline = xml_outline_blocking(path.to_string_lossy().to_string())
            .unwrap()
            .unwrap();
        assert!(outline.issue.is_some());
        assert!(outline.root.is_some());
        assert!(outline.issue.as_ref().unwrap().line.unwrap() >= 1);
    }

    #[test]
    fn unknown_entity_is_preserved() {
        let outline = parse_ok("<root>&custom;</root>");
        assert_eq!(outline.root.unwrap().text, "&custom;");
    }

    #[test]
    fn binary_returns_issue() {
        // PNG 头 + NUL：确保 text_diff 的二进制探测命中（纯 4 字节 NUL 可能被 UTF-16 启发式误判）。
        let path = temp_file(
            "bin.xml",
            b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01",
        );
        let outline = xml_outline_blocking(path.to_string_lossy().to_string())
            .unwrap()
            .unwrap();
        assert_eq!(outline.root, None);
        assert_eq!(outline.issue.as_ref().unwrap().kind, "binary");
    }

    #[test]
    fn outline_serializes_camel_case_and_skips_false_truncated() {
        let outline = parse_ok("<root><a x=\"1\">hi</a></root>");
        let value = serde_json::to_value(&outline).unwrap();
        assert_eq!(value["nodeCount"], 2);
        assert_eq!(value["root"]["tag"], "root");
        assert_eq!(value["root"]["children"][0]["attrs"][0]["name"], "x");
        assert!(value["root"]["children"][0].get("truncated").is_none());
    }

    #[test]
    fn non_absolute_returns_none() {
        assert!(xml_outline_blocking("relative.xml".into())
            .unwrap()
            .is_none());
    }

    #[test]
    fn utf16_text_is_decoded() {
        let bytes = [
            0xFF, 0xFE, b'<', 0, b'r', 0, b'o', 0, b'o', 0, b't', 0, b'/', 0, b'>', 0,
        ];
        let path = temp_file("utf16.xml", &bytes);
        let outline = xml_outline_blocking(path.to_string_lossy().to_string())
            .unwrap()
            .unwrap();
        assert_eq!(outline.encoding, "UTF-16LE");
        assert_eq!(outline.root.unwrap().tag, "root");
    }
}

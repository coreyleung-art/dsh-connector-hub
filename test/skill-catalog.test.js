// 推荐技能目录：字段完整、安装命令与提示词安全。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SKILL_CATALOG, findSkill, buildSkillInstallPrompt } from '../lib/skill-catalog.js'

test('夸克官方 Skill：字段完整、许可证正确', () => {
  const skill = findSkill('quarkclouddrive')
  assert.ok(skill !== null)
  assert.equal(skill.license, 'Apache-2.0')
  assert.match(skill.repo, /quark-clouddrive/)
  assert.match(skill.install, /install\.sh/)
  assert.ok(skill.requires.length > 0)
  assert.equal(findSkill('nope'), null)
})

test('安装提示词：包含仓库、全局目录与不代填账号', () => {
  const skill = findSkill('quarkclouddrive')
  const prompt = buildSkillInstallPrompt(skill)
  assert.match(prompt, /~\/\.agents\/skills\/quarkclouddrive/)
  assert.match(prompt, /install\.sh/)
  assert.match(prompt, /不要代填账号密码/)
  assert.match(prompt, /不要在回复或日志里输出任何 token/)
})

test('目录内每条技能都有中文名、摘要与安装命令', () => {
  for (const skill of SKILL_CATALOG) {
    assert.ok(skill.name.length > 0)
    assert.ok(skill.summary.length > 0)
    assert.ok(skill.install.length > 0)
    assert.ok(skill.docs.startsWith('https://'))
  }
})

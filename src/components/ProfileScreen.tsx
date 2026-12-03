import { useState } from 'react'
import { ArrowLeft, Check, Plus, Trash2, Users } from 'lucide-react'
import type { ChildProfile, ParentAccount } from '../types'
import { generateId } from '../storage/db'

const EMOJI_OPTIONS = ['🕺', '💃', '⭐', '🔥', '🎵', '🐱', '🐶', '🦊', '🐰', '🐼']
const COLOR_OPTIONS = ['#FCE7F3', '#DBEAFE', '#DCFCE7', '#FEF3C7', '#F3E8FF', '#FFE4E6']
const GRADE_OPTIONS = [
  '小学1年生',
  '小学2年生',
  '小学3年生',
  '小学4年生',
  '小学5年生',
  '小学6年生',
  '中学1年生',
  '中学2年生',
  '中学3年生',
]

interface ProfileScreenProps {
  parent: ParentAccount
  profiles: ChildProfile[]
  activeChildId: string | null
  onSelectChild: (childId: string) => void
  onSaveProfile: (profile: ChildProfile) => Promise<void>
  onDeleteProfile: (childId: string) => Promise<void>
  onBack: () => void
}

export function ProfileScreen({
  parent,
  profiles,
  activeChildId,
  onSelectChild,
  onSaveProfile,
  onDeleteProfile,
  onBack,
}: ProfileScreenProps) {
  const [showForm, setShowForm] = useState(profiles.length === 0)
  const [name, setName] = useState('')
  const [grade, setGrade] = useState('小学3年生')
  const [emoji, setEmoji] = useState(EMOJI_OPTIONS[0])
  const [color, setColor] = useState(COLOR_OPTIONS[0])
  const [saving, setSaving] = useState(false)

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    setSaving(true)
    try {
      const profile: ChildProfile = {
        id: generateId('child'),
        parentId: parent.id,
        name: trimmed,
        grade,
        avatarEmoji: emoji,
        avatarColor: color,
        createdAt: Date.now(),
      }
      await onSaveProfile(profile)
      onSelectChild(profile.id)
      setName('')
      setShowForm(false)
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <header className="app-header">
        <button className="btn btn-ghost" onClick={onBack} aria-label="戻る">
          <ArrowLeft size={20} />
          <span>もどる</span>
        </button>
        <div style={{ fontWeight: 800, fontSize: 15 }}>プロフィール切替</div>
        <div style={{ width: 64 }} />
      </header>

      <div className="screen-body">
        <div className="card" style={{ marginBottom: 14, background: '#FDF2F8' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
            <Users size={16} color="#EC6D9C" />
            <span style={{ fontSize: 13, fontWeight: 800 }}>{parent.displayName}</span>
          </div>
          <p style={{ margin: 0, fontSize: 12, color: '#64748B', lineHeight: 1.5 }}>
            1つのスマホで、きょうだい複数人のれんしゅう記録をわけて保存できます。データはすべてこの端末内に安全に保存されます。
          </p>
        </div>

        <div className="section-header">
          <h2 className="section-title">子どもプロフィール（{profiles.length}人）</h2>
          {!showForm && (
            <button className="btn btn-secondary" onClick={() => setShowForm(true)}>
              <Plus size={15} />
              追加する
            </button>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {profiles.map((child) => {
            const isActive = child.id === activeChildId
            return (
              <div
                key={child.id}
                className="card"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  borderColor: isActive ? '#EC6D9C' : undefined,
                  borderWidth: isActive ? 2 : 1,
                  cursor: 'pointer',
                }}
                onClick={() => {
                  onSelectChild(child.id)
                  onBack()
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <div
                    className="avatar-circle lg"
                    style={{ background: child.avatarColor }}
                  >
                    {child.avatarEmoji}
                  </div>
                  <div>
                    <div style={{ fontWeight: 800, fontSize: 16 }}>{child.name}</div>
                    <div style={{ fontSize: 12, color: '#64748B' }}>{child.grade}</div>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {isActive && (
                    <span className="badge">
                      <Check size={12} /> 選択中
                    </span>
                  )}
                  {profiles.length > 1 && (
                    <button
                      className="btn btn-danger-ghost"
                      style={{ padding: 8 }}
                      title="プロフィールを削除"
                      onClick={(e) => {
                        e.stopPropagation()
                        if (
                          window.confirm(
                            `${child.name}さんのプロフィールと録画データを削除しますか？`
                          )
                        ) {
                          void onDeleteProfile(child.id)
                        }
                      }}
                    >
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        {showForm && (
          <form className="card" style={{ marginTop: 16 }} onSubmit={handleSubmit}>
            <h3 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 800 }}>
              あたらしい子どもを追加
            </h3>

            <div className="form-group">
              <label className="form-label">なまえ（ニックネーム）</label>
              <input
                className="form-input"
                type="text"
                placeholder="例：ゆうた / ゆい"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                maxLength={20}
              />
            </div>

            <div className="form-group">
              <label className="form-label">がくねん</label>
              <select
                className="form-select"
                value={grade}
                onChange={(e) => setGrade(e.target.value)}
              >
                {GRADE_OPTIONS.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label className="form-label">アイコン</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {EMOJI_OPTIONS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setEmoji(item)}
                    style={{
                      width: 38,
                      height: 38,
                      borderRadius: 10,
                      border: emoji === item ? '2px solid #EC6D9C' : '1px solid #E2E8F0',
                      background: emoji === item ? '#FCE7F3' : '#fff',
                      fontSize: 18,
                      cursor: 'pointer',
                    }}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">テーマカラー</label>
              <div style={{ display: 'flex', gap: 8 }}>
                {COLOR_OPTIONS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setColor(c)}
                    style={{
                      width: 32,
                      height: 32,
                      borderRadius: '50%',
                      background: c,
                      border: color === c ? '3px solid #EC6D9C' : '1px solid #CBD5E1',
                      cursor: 'pointer',
                    }}
                  />
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
              {profiles.length > 0 && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  style={{ flex: 1, border: '1px solid #E2E8F0' }}
                  onClick={() => setShowForm(false)}
                >
                  キャンセル
                </button>
              )}
              <button
                type="submit"
                className="btn btn-primary"
                style={{ flex: 2 }}
                disabled={saving || !name.trim()}
              >
                {saving ? 'ほぞん中...' : 'このプロフィールを登録'}
              </button>
            </div>
          </form>
        )}

        <div
          style={{
            marginTop: 24,
            textAlign: 'center',
            fontSize: 11,
            color: '#94A3B8',
          }}
        >
          PuReMaI（プレマイ） アプリバージョン v{__APP_VERSION__}
        </div>
      </div>
    </>
  )
}

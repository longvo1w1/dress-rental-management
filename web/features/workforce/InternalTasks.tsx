import { ClockInput } from "../../shared/ui/ClockInput";
import { formatDateTime24 } from "../../shared/time-format";
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { Json } from "../../../shared/business";
import type { InternalTaskTemplate, OperationalTask } from "../../../server/shared/contracts/workforce";
import {
  taskFrequencyLabels,
  taskPriorityLabels,
  taskStatusLabels,
} from "../../../shared/internal-tasks";
import { api } from "../../infrastructure/api";
import { useAuth } from "../../app/providers/AuthProvider";
import { Form, Modal, PageTitle, State, string, useResource } from "../../shared/ui/components";

type Task = Omit<Json<OperationalTask>, 'history'> & {
  history?: (NonNullable<Json<OperationalTask>['history']>[number] & { actorName?: string })[];
  employeeName?: string;
  roleName?: string;
  schedule?: { startTime: string; endTime: string; assignment: string } | null;
};
type Template = Json<InternalTaskTemplate>;
type Options = {
  employees: { _id: string; fullName: string; employeeCode: string }[];
  roles: { _id: string; name: string }[];
};
const changed = () => window.dispatchEvent(new Event('internal-tasks-changed'));
function useTaskResource<T>(path: string) {
  const resource = useResource<T>(path),
    reload = useRef(resource.reload);
  reload.current = resource.reload;
  useEffect(() => {
    if (!path) return;
    const refresh = () => {
      if (!document.hidden) reload.current();
    };
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener('internal-tasks-changed', refresh);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('internal-tasks-changed', refresh);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [path]);
  return resource;
}
function deadline(value: string | null) {
  return value
    ? formatDateTime24(
        new Date(value),
        {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        },
        'vi-VN',
      )
    : 'Chưa có hạn';
}
function TaskCard({ task, detail }: { task: Task; detail?: () => void }) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const lock = useRef(false);
  const closed = ['COMPLETED', 'CANCELLED'].includes(task.status);
  const soon = !closed && task.dueAt && new Date(task.dueAt).getTime() - Date.now() <= 30 * 60000;
  const fresh =
    !closed && task.assignedAt && Date.now() - new Date(task.assignedAt).getTime() < 60 * 60000;
  async function update(path: string, body: object) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await api(path, { method: path.includes('/checklist/') ? 'PATCH' : 'POST', body });
      changed();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Không thể cập nhật việc.');
      changed();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <article className={`internal-task-card${task.status === 'OVERDUE' ? ' is-overdue' : ''}`}>
      <div className="internal-task-badges">
        <span>{taskPriorityLabels[task.priority]}</span>
        <span>{taskStatusLabels[task.status]}</span>
        {task.required && <span>Bắt buộc</span>}
        {task.status === 'OVERDUE' ? (
          <b>QUÁ HẠN</b>
        ) : soon ? (
          <b>SẮP ĐẾN HẠN</b>
        ) : fresh ? (
          <b>MỚI</b>
        ) : null}
      </div>
      <h3>{task.title}</h3>
      <p>
        {task.employeeName ?? ''} · Hạn: {deadline(task.dueAt)}
      </p>
      {task.description && <p>{task.description}</p>}
      <div className="internal-task-checklist">
        {task.checklistItems?.map((item) => (
          <label key={item.id}>
            <input
              type="checkbox"
              checked={item.completed}
              disabled={busy || closed}
              onChange={(event) =>
                void update(
                  `/operational-tasks/${task._id}/checklist/${encodeURIComponent(item.id)}`,
                  { completed: event.target.checked, version: task.version },
                )
              }
            />
            <span>
              {item.title}
              {item.required && <small> · Bắt buộc</small>}
            </span>
          </label>
        ))}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="internal-task-actions">
        {!closed && (
          <>
            <button
              disabled={busy}
              onClick={() =>
                void update(`/operational-tasks/${task._id}/transition`, {
                  status: 'IN_PROGRESS',
                  version: task.version,
                })
              }
            >
              Bắt đầu
            </button>
            <button
              className="primary"
              disabled={
                busy || task.checklistItems?.some((item) => item.required && !item.completed)
              }
              onClick={() =>
                void update(`/operational-tasks/${task._id}/transition`, {
                  status: 'COMPLETED',
                  version: task.version,
                })
              }
            >
              Hoàn thành
            </button>
          </>
        )}
        {detail && <button onClick={detail}>Chi tiết</button>}
      </div>
    </article>
  );
}
export function TodayTasks({ employeeId }: { employeeId?: string }) {
  const auth = useAuth(),
    resource = useTaskResource<{ items: Task[]; total: number }>(
      auth.hasPermission('tasks.view')
        ? `/operational-tasks?today=true&limit=100&${employeeId ? `employeeId=${employeeId}` : 'mine=true'}&scope=${auth.user?.activeBranch ?? ''}`
        : '',
    );
  const [selected, setSelected] = useState<string | null>(null);
  if (!auth.hasPermission('tasks.view')) return null;
  const open =
    resource.data?.items.filter((task) => !['COMPLETED', 'CANCELLED'].includes(task.status)) ?? [];
  return (
    <section className="panel internal-today">
      <div className="internal-task-heading">
        <h2>Việc hôm nay</h2>
        <Link to={`/tasks${employeeId ? `?employeeId=${employeeId}` : ''}`}>Xem tất cả</Link>
      </div>
      <p>{open.length} việc chưa hoàn thành</p>
      <State
        {...resource}
        retry={resource.reload}
        empty={!resource.data?.items.length}
        emptyTitle="Chưa có công việc"
      >
        <div className="internal-task-grid">
          {resource.data?.items.slice(0, 4).map((task) => (
            <TaskCard key={task._id} task={task} detail={() => setSelected(task._id)} />
          ))}
        </div>
      </State>
      {selected && <TaskDetail id={selected} close={() => setSelected(null)} />}
    </section>
  );
}
export function TaskReminderBanner() {
  const auth = useAuth();
  const resource = useTaskResource<{
    items: {
      _id: string;
      title: string;
      message: string;
      entityId: string;
      metadata?: { dueAt?: string };
    }[];
  }>(
    auth.hasPermission('tasks.view')
      ? `/operational-tasks/notifications?scope=${auth.user?.activeBranch ?? ''}`
      : '',
  );
  const notice = resource.data?.items[0];
  const [error, setError] = useState('');
  if (!notice) return null;
  return (
    <aside className="internal-task-reminder" role="status">
      <div>
        <strong>{notice.title}</strong>
        <span>
          {notice.message} · Hạn: {deadline(notice.metadata?.dueAt ?? null)}
        </span>
      </div>
      <Link to={`/tasks?taskId=${notice.entityId}`}>Xem việc ({resource.data?.items.length})</Link>
      <button
        aria-label="Đánh dấu đã đọc"
        onClick={() =>
          void api(`/internal-task-notifications/${notice._id}/read`, { method: 'POST' })
            .then(() => {
              setError('');
              changed();
            })
            .catch((reason) =>
              setError(reason instanceof Error ? reason.message : 'Không thể cập nhật thông báo.'),
            )
        }
      >
        ✓ Đã đọc
      </button>
      {error && <p className="error">{error}</p>}
    </aside>
  );
}
export function EmployeeTasks({ employeeId }: { employeeId: string }) {
  const resource = useTaskResource<{ items: Task[]; total: number }>(
    `/operational-tasks?employeeId=${employeeId}&limit=100`,
  );
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <>
      <TodayTasks employeeId={employeeId} />
      <h3>Công việc và lịch sử hoàn thành</h3>
      <State {...resource} retry={resource.reload} empty={!resource.data?.items.length}>
        <div className="internal-task-grid">
          {resource.data?.items.map((task) => (
            <TaskCard key={task._id} task={task} detail={() => setSelected(task._id)} />
          ))}
        </div>
      </State>
      <Link to={`/tasks?employeeId=${employeeId}`}>Xem toàn bộ công việc</Link>
      {selected && <TaskDetail id={selected} close={() => setSelected(null)} />}
    </>
  );
}
function TaskDetail({ id, close }: { id: string; close: () => void }) {
  const resource = useTaskResource<Task>(`/operational-tasks/${id}`),
    auth = useAuth();
  const [editing, setEditing] = useState(false),
    [error, setError] = useState(''),
    [note, setNote] = useState<string | null>(null);
  return (
    <Modal title="Chi tiết công việc" close={close}>
      <State {...resource} retry={resource.reload}>
        {resource.data && (
          <>
            <TaskCard task={resource.data} />
            <dl className="details">
              <div>
                <dt>Vị trí</dt>
                <dd>{resource.data.roleName}</dd>
              </div>
              <div>
                <dt>Ca</dt>
                <dd>
                  {resource.data.schedule
                    ? `${deadline(resource.data.schedule.startTime)} – ${deadline(resource.data.schedule.endTime)} · ${resource.data.schedule.assignment}`
                    : 'Ngoài ca / giao riêng'}
                </dd>
              </div>
              <div>
                <dt>Liên quan</dt>
                <dd>
                  {resource.data.relatedEntityType || '—'} {resource.data.relatedEntityId}
                </dd>
              </div>
              <div>
                <dt>Ghi chú</dt>
                <dd>{resource.data.notes || '—'}</dd>
              </div>
            </dl>
            {!['COMPLETED', 'CANCELLED'].includes(resource.data.status) && (
              <Form
                submit="Lưu ghi chú"
                onSave={async () => {
                  await api(`/operational-tasks/${id}/transition`, {
                    method: 'POST',
                    body: {
                      status: 'IN_PROGRESS',
                      notes: note ?? resource.data!.notes,
                      version: resource.data!.version,
                    },
                  });
                  changed();
                }}
              >
                <label>
                  Ghi chú kết quả
                  <textarea
                    value={note ?? resource.data.notes}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </label>
              </Form>
            )}
            <h3>Lịch sử</h3>
            <ol className="internal-task-history">
              {resource.data.history?.map((item, index) => (
                <li key={index}>
                  {deadline(item.at)} ·{' '}
                  {(
                    {
                      TASK_ASSIGN: 'Giao việc',
                      TASK_REASSIGN: 'Giao lại',
                      TASK_START: 'Bắt đầu',
                      TASK_COMPLETE: 'Hoàn thành',
                      TASK_CANCEL: 'Hủy',
                      TASK_UPDATE: 'Cập nhật',
                      TASK_CHECKLIST_UPDATE: 'Cập nhật checklist',
                    } as Record<string, string>
                  )[item.action] ?? item.action}{' '}
                  · {item.actorName ?? (item.actorId === 'SYSTEM' ? 'Hệ thống' : 'Nhân viên')}{' '}
                  {item.note}
                </li>
              ))}
            </ol>
            {auth.hasPermission('tasks.manage') &&
              !['COMPLETED', 'CANCELLED'].includes(resource.data.status) && (
                <div className="internal-task-actions">
                  <button onClick={() => setEditing(true)}>Chỉnh / Giao lại</button>
                  <button
                    onClick={() =>
                      void api(`/operational-tasks/${id}/transition`, {
                        method: 'POST',
                        body: { status: 'CANCELLED', version: resource.data!.version },
                      })
                        .then(changed)
                        .catch((reason) =>
                          setError(
                            reason instanceof Error ? reason.message : 'Không thể hủy việc.',
                          ),
                        )
                    }
                  >
                    Hủy công việc
                  </button>
                </div>
              )}
            {error && <p className="error">{error}</p>}
            {editing && <TaskEditor task={resource.data} close={() => setEditing(false)} />}
          </>
        )}
      </State>
    </Modal>
  );
}
function TaskEditor({ close, task }: { close: () => void; task?: Task }) {
  const options = useResource<Options>('/internal-task-options'),
    key = useRef(crypto.randomUUID());
  const local = (value: string | null) =>
    value
      ? new Date(new Date(value).getTime() - new Date(value).getTimezoneOffset() * 60000)
          .toISOString()
          .slice(0, 16)
      : '';
  return (
    <Modal title={task ? 'Chỉnh / Giao lại công việc' : 'Giao việc'} close={close}>
      <State {...options} retry={options.reload}>
        <Form
          submit="Lưu công việc"
          onSave={async (data) => {
            const body = {
              title: string(data, 'title'),
              description: string(data, 'description'),
              assignedTo: string(data, 'assignedTo'),
              dueAt: new Date(string(data, 'dueAt')).toISOString(),
              priority: string(data, 'priority'),
              notes: string(data, 'notes'),
            };
            await api(task ? `/operational-tasks/${task._id}` : '/operational-tasks', {
              method: task ? 'PATCH' : 'POST',
              body: task
                ? { ...body, version: task.version }
                : {
                    ...body,
                    idempotencyKey: key.current,
                    type: 'INTERNAL',
                    required: Boolean(data.get('required')),
                    relatedEntityType: string(data, 'relatedEntityType'),
                    relatedEntityId: string(data, 'relatedEntityId'),
                    checklistItems: string(data, 'checklist')
                      .split('\n')
                      .map((title) => title.trim())
                      .filter(Boolean)
                      .map((title, index) => ({ id: `item-${index + 1}`, title, required: true })),
                  },
            });
            changed();
            close();
          }}
        >
          <label>
            Nhân viên
            <select name="assignedTo" required defaultValue={task?.assignedTo ?? ''}>
              <option value="">Chọn nhân viên</option>
              {options.data?.employees.map((employee) => (
                <option key={employee._id} value={employee._id}>
                  {employee.fullName} · {employee.employeeCode}
                </option>
              ))}
            </select>
          </label>
          <label>
            Tiêu đề
            <input name="title" required maxLength={200} defaultValue={task?.title} />
          </label>
          <label>
            Mô tả
            <textarea name="description" defaultValue={task?.description} />
          </label>
          <div className="form-grid">
            <label>
              Hạn hoàn thành
              <ClockInput
                name="dueAt"
                type="datetime-local"
                required
                defaultValue={local(task?.dueAt ?? null)}
              />
            </label>
            <label>
              Ưu tiên
              <select name="priority" defaultValue={task?.priority ?? 'NORMAL'}>
                {Object.entries(taskPriorityLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {!task && (
            <>
              <label>
                <input type="checkbox" name="required" /> Công việc bắt buộc
              </label>
              <label>
                Checklist (mỗi dòng một mục bắt buộc)
                <textarea name="checklist" />
              </label>
              <details>
                <summary>Liên kết nghiệp vụ (tùy chọn)</summary>
                <label>
                  Loại liên quan
                  <select name="relatedEntityType">
                    <option value="">Không liên kết</option>
                    {[
                      'RENTAL',
                      'CUSTOMER',
                      'INVENTORY',
                      'EMPLOYEE',
                      'EVENT',
                      'MAINTENANCE',
                      'OTHER',
                    ].map((type) => (
                      <option key={type}>{type}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Mã tham chiếu liên quan
                  <input name="relatedEntityId" />
                </label>
              </details>
            </>
          )}
          <label>
            Ghi chú
            <textarea name="notes" defaultValue={task?.notes} />
          </label>
        </Form>
      </State>
    </Modal>
  );
}
function TemplateEditor({
  template,
  clone,
  close,
}: {
  template?: Template;
  clone?: boolean;
  close: () => void;
}) {
  const options = useResource<Options>('/internal-task-options');
  const [items, setItems] = useState(
    template?.checklistItems ?? [{ id: crypto.randomUUID(), title: '', required: true }],
  );
  return (
    <Modal
      title={
        clone ? 'Nhân bản mẫu checklist' : template ? 'Chỉnh mẫu checklist' : 'Tạo mẫu checklist'
      }
      close={close}
    >
      <State {...options} retry={options.reload}>
        <Form
          submit="Lưu mẫu"
          onSave={async (data) => {
            const body = {
              title: string(data, 'title'),
              description: string(data, 'description'),
              roleId: string(data, 'roleId'),
              frequency: string(data, 'frequency'),
              priority: string(data, 'priority'),
              defaultDueOffset: Number(data.get('defaultDueOffset')),
              dueAnchor: string(data, 'dueAnchor'),
              required: Boolean(data.get('required')),
              active: Boolean(data.get('active')),
              checklistItems: items,
              customDates: string(data, 'customDates')
                .split(/[\s,]+/)
                .filter(Boolean),
            };
            await api(
              template && !clone
                ? `/internal-task-templates/${template._id}`
                : '/internal-task-templates',
              {
                method: template && !clone ? 'PUT' : 'POST',
                body: template && !clone ? { ...body, version: template.version } : body,
              },
            );
            changed();
            close();
          }}
        >
          <label>
            Tên mẫu
            <input
              name="title"
              required
              defaultValue={template ? `${template.title}${clone ? ' (bản sao)' : ''}` : ''}
            />
          </label>
          <label>
            Mô tả
            <textarea name="description" defaultValue={template?.description} />
          </label>
          <label>
            Vị trí / Vai trò
            <select name="roleId" required defaultValue={template?.roleId ?? ''}>
              <option value="">Chọn vai trò</option>
              {options.data?.roles.map((role) => (
                <option key={role._id} value={role._id}>
                  {role.name}
                </option>
              ))}
            </select>
          </label>
          <div className="form-grid">
            <label>
              Tần suất
              <select name="frequency" defaultValue={template?.frequency ?? 'PER_SHIFT'}>
                {Object.entries(taskFrequencyLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Ưu tiên
              <select name="priority" defaultValue={template?.priority ?? 'NORMAL'}>
                {Object.entries(taskPriorityLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="form-grid">
            <label>
              Mốc tính hạn
              <select name="dueAnchor" defaultValue={template?.dueAnchor ?? 'START'}>
                <option value="START">Sau đầu ca / đầu kỳ</option>
                <option value="END">Trước cuối ca / cuối kỳ</option>
              </select>
            </label>
            <label>
              Số phút từ mốc
              <input
                name="defaultDueOffset"
                type="number"
                min="0"
                max="44640"
                required
                defaultValue={template?.defaultDueOffset ?? 15}
              />
            </label>
          </div>
          <label>
            Ngày tùy chỉnh (YYYY-MM-DD, cách nhau bằng dấu phẩy)
            <textarea name="customDates" defaultValue={template?.customDates.join(', ')} />
          </label>
          <div className="internal-task-checklist">
            {items.map((item, index) => (
              <div className="internal-template-item" key={item.id}>
                <input
                  aria-label={`Mục checklist ${index + 1}`}
                  required
                  value={item.title}
                  onChange={(event) =>
                    setItems((current) =>
                      current.map((value) =>
                        value.id === item.id ? { ...value, title: event.target.value } : value,
                      ),
                    )
                  }
                />
                <label>
                  <input
                    type="checkbox"
                    checked={item.required}
                    onChange={(event) =>
                      setItems((current) =>
                        current.map((value) =>
                          value.id === item.id
                            ? { ...value, required: event.target.checked }
                            : value,
                        ),
                      )
                    }
                  />{' '}
                  Bắt buộc
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setItems((current) => current.filter((value) => value.id !== item.id))
                  }
                >
                  Xóa
                </button>
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={() =>
              setItems((current) => [
                ...current,
                { id: crypto.randomUUID(), title: '', required: true },
              ])
            }
          >
            + Thêm mục
          </button>
          <label>
            <input name="required" type="checkbox" defaultChecked={template?.required ?? true} />{' '}
            Checklist bắt buộc
          </label>
          <label>
            <input name="active" type="checkbox" defaultChecked={template?.active ?? true} /> Đang
            dùng
          </label>
        </Form>
      </State>
    </Modal>
  );
}
function Templates() {
  const resource = useTaskResource<{ items: Template[] }>('/internal-task-templates'),
    options = useResource<Options>('/internal-task-options');
  const [editor, setEditor] = useState<{ template?: Template; clone?: boolean } | null>(null),
    [error, setError] = useState('');
  const body = (template: Template) => ({
    title: template.title,
    description: template.description,
    roleId: template.roleId,
    frequency: template.frequency,
    required: template.required,
    priority: template.priority,
    defaultDueOffset: template.defaultDueOffset,
    dueAnchor: template.dueAnchor,
    active: !template.active,
    checklistItems: template.checklistItems,
    customDates: template.customDates,
    version: template.version,
  });
  return (
    <>
      <div className="internal-task-actions">
        <button className="primary" onClick={() => setEditor({})}>
          + Tạo mẫu
        </button>
        <button
          onClick={() =>
            void api('/internal-task-templates/defaults', { method: 'POST' })
              .then(changed)
              .catch((reason) =>
                setError(reason instanceof Error ? reason.message : 'Không thể khởi tạo mẫu.'),
              )
          }
        >
          Khởi tạo checklist vị trí mặc định
        </button>
      </div>
      {error && <p className="error">{error}</p>}
      <State {...resource} retry={resource.reload} empty={!resource.data?.items.length}>
        <div className="internal-task-grid">
          {resource.data?.items.map((template) => (
            <article className="internal-task-card" key={template._id}>
              <h3>{template.title}</h3>
              <p>
                {options.data?.roles.find((role) => role._id === template.roleId)?.name} ·{' '}
                {taskFrequencyLabels[template.frequency]}
              </p>
              <p>
                {template.checklistItems.length} mục · {template.required ? 'Bắt buộc' : 'Tùy chọn'}{' '}
                · {template.active ? 'Đang dùng' : 'Đã tắt'}
              </p>
              <div className="internal-task-actions">
                <button onClick={() => setEditor({ template })}>Chỉnh</button>
                <button onClick={() => setEditor({ template, clone: true })}>Nhân bản</button>
                <button
                  onClick={() =>
                    void api(`/internal-task-templates/${template._id}`, {
                      method: 'PUT',
                      body: body(template),
                    })
                      .then(changed)
                      .catch((reason) =>
                        setError(
                          reason instanceof Error ? reason.message : 'Không thể cập nhật mẫu.',
                        ),
                      )
                  }
                >
                  {template.active ? 'Tắt' : 'Bật'}
                </button>
              </div>
            </article>
          ))}
        </div>
      </State>
      {editor && <TemplateEditor {...editor} close={() => setEditor(null)} />}
    </>
  );
}
function TeamProgress() {
  const resource = useTaskResource<{
      summary: {
        total: number;
        completed: number;
        pending: number;
        inProgress: number;
        overdue: number;
        required: number;
        requiredCompleted: number;
        completionRate: number;
      };
      employees: {
        employeeId: string;
        fullName: string;
        completed: number;
        total: number;
        overdue: number;
      }[];
      positions: { roleId: string; completed: number; total: number }[];
    }>('/operational-tasks/report'),
    options = useResource<Options>('/internal-task-options');
  return (
    <State {...resource} retry={resource.reload}>
      {resource.data && (
        <>
          <h2>Tiến độ hôm nay</h2>
          <div className="internal-team-summary">
            {Object.entries({
              'Tổng việc': resource.data.summary.total,
              'Đã hoàn thành': resource.data.summary.completed,
              'Chưa làm': resource.data.summary.pending,
              'Đang làm': resource.data.summary.inProgress,
              'Quá hạn': resource.data.summary.overdue,
              'Tỷ lệ hoàn thành': `${Math.round(resource.data.summary.completionRate * 100)}%`,
              'Checklist bắt buộc': `${resource.data.summary.requiredCompleted}/${resource.data.summary.required}`,
            }).map(([label, value]) => (
              <div key={label}>
                <strong>{value}</strong>
                <span>{label}</span>
              </div>
            ))}
          </div>
          <div className="internal-task-grid">
            {resource.data.employees.map((employee) => (
              <article className="internal-task-card" key={employee.employeeId}>
                <Link to={`/tasks?employeeId=${employee.employeeId}`}>{employee.fullName}</Link>
                <strong>
                  {employee.completed}/{employee.total} hoàn thành
                </strong>
                <span>{employee.overdue} quá hạn</span>
              </article>
            ))}
          </div>
          <h3>Theo vị trí</h3>
          <div className="internal-task-grid">
            {resource.data.positions.map((position) => (
              <article className="internal-task-card" key={position.roleId}>
                {options.data?.roles.find((role) => role._id === position.roleId)?.name ??
                  'Giao riêng'}{' '}
                · {position.completed}/{position.total} hoàn thành
              </article>
            ))}
          </div>
        </>
      )}
    </State>
  );
}
export function InternalTasksPage() {
  const auth = useAuth(),
    canManage = auth.hasPermission('tasks.manage'),
    [params] = useSearchParams();
  const [tab, setTab] = useState('MY'),
    [status, setStatus] = useState(''),
    [page, setPage] = useState(1),
    [creating, setCreating] = useState(false),
    [selected, setSelected] = useState<string | null>(params.get('taskId'));
  useEffect(() => {
    setSelected(params.get('taskId'));
    if (params.get('employeeId')) setTab('TEAM');
  }, [params]);
  const query = new URLSearchParams({
    limit: '24',
    page: String(page),
    ...(tab === 'MY' ? { mine: 'true' } : {}),
    ...(status ? { status } : {}),
    ...(params.get('employeeId') ? { employeeId: params.get('employeeId')! } : {}),
    scope: auth.user?.activeBranch ?? '',
  });
  const resource = useTaskResource<{ items: Task[]; total: number }>(`/operational-tasks?${query}`);
  return (
    <>
      <PageTitle
        eyebrow="NHÂN SỰ"
        title="Công việc nội bộ"
        description="Checklist theo vị trí và ca, việc được giao và tiến độ đội ngũ."
      >
        {canManage && (
          <button className="primary" onClick={() => setCreating(true)}>
            + Giao việc
          </button>
        )}
      </PageTitle>
      <nav className="internal-task-tabs" aria-label="Công việc nhân sự">
        {[
          ['MY', 'Việc của tôi'],
          ...(canManage
            ? [
                ['TEAM', 'Công việc đội ngũ'],
                ['PROGRESS', 'Tiến độ hôm nay'],
                ['TEMPLATES', 'Mẫu checklist'],
              ]
            : []),
        ].map(([value, label]) => (
          <button
            className={tab === value ? 'active' : ''}
            key={value}
            onClick={() => {
              setTab(value);
              setPage(1);
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {tab === 'TEMPLATES' && canManage ? (
        <Templates />
      ) : tab === 'PROGRESS' && canManage ? (
        <TeamProgress />
      ) : (
        <>
          {tab === 'MY' && <TodayTasks />}
          <div className="internal-task-heading">
            <h2>{tab === 'MY' ? 'Tất cả việc của tôi' : 'Công việc đội ngũ'}</h2>
            <label>
              Trạng thái
              <select
                value={status}
                onChange={(event) => {
                  setStatus(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">Tất cả</option>
                {['PENDING', 'IN_PROGRESS', 'OVERDUE', 'COMPLETED', 'CANCELLED'].map((value) => (
                  <option key={value} value={value}>
                    {taskStatusLabels[value]}
                  </option>
                ))}
              </select>
            </label>
            <button onClick={resource.reload}>Làm mới</button>
          </div>
          <State {...resource} retry={resource.reload} empty={!resource.data?.items.length}>
            <div className="internal-task-grid">
              {resource.data?.items.map((task) => (
                <TaskCard key={task._id} task={task} detail={() => setSelected(task._id)} />
              ))}
            </div>
          </State>
          <div className="internal-task-actions">
            <button disabled={page === 1} onClick={() => setPage((value) => value - 1)}>
              Trước
            </button>
            <span>
              Trang {page} · {resource.data?.total ?? 0} việc
            </span>
            <button
              disabled={page * 24 >= (resource.data?.total ?? 0)}
              onClick={() => setPage((value) => value + 1)}
            >
              Sau
            </button>
          </div>
        </>
      )}
      {creating && <TaskEditor close={() => setCreating(false)} />}
      {selected && <TaskDetail id={selected} close={() => setSelected(null)} />}
    </>
  );
}

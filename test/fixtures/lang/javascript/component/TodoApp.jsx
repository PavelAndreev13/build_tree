import React, { useState, useEffect as useMountEffect } from 'react';
import { observable, computed, action } from 'mobx';

/** Row of the todo list. */
const TodoRow = ({ todo, onToggle }) => (
  <li onClick={() => onToggle(todo.id)}>{todo.title}</li>
);

// Store shared by the list and its toolbar.
@persisted('todos')
export class TodoStore {
  @observable items = [];

  @action
  add(title) {
    const id = this.items.length + 1;
    this.items.push({ id, title });
  }

  /** Items that are still open. */
  @computed
  get open() {
    return this.items.filter((item) => !item.done);
  }

  @action.bound toggle(id) {
    this.items[id - 1].done = true;
  }
}

export function useTodos(store) {
  const [items, setItems] = useState(store.items);
  useMountEffect(() => setItems(store.items), [store]);
  return items;
}

export default class extends React.Component {
  state = { filter: 'all' };

  handleSelect(filter) {
    this.setState({ filter });
  }

  render() {
    const { store } = this.props;
    return (
      <ul>
        {store.open.map((todo) => (
          <TodoRow key={todo.id} todo={todo} onToggle={store.toggle} />
        ))}
      </ul>
    );
  }
}

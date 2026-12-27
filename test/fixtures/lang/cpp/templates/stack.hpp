#pragma once

#include <concepts>
#include <cstddef>
#include <vector>

#include "countable.hpp"

namespace ds {

// Values that can be ordered.
template <typename T>
concept Ordered = requires(T a, T b) {
    { a < b } -> std::convertible_to<bool>;
};

/// A last-in, first-out container.
template <
    typename T,
    typename Storage = std::vector<T>  // any sequence with push_back
>
class Stack : public Countable<Stack<T, Storage>> {
    Storage items_;

public:
    void push(T value);
    template <typename... Args>
    void emplace(Args&&... args);
};

template <typename T, typename Storage>
void Stack<T, Storage>::push(T value) {
    items_.push_back(value);
}

template <typename T, typename Storage>
template <typename... Args>
void Stack<T, Storage>::emplace(Args&&... args) {
    items_.emplace_back(static_cast<Args&&>(args)...);
}

template <typename T>
Stack(T) -> Stack<T>;

template <typename T>
struct Hash {
    std::size_t operator()(const T& value) const;
};

/// Integers hash to themselves.
template <>
struct Hash<int> {
    std::size_t operator()(int value) const { return value; }
};

template <typename T>
struct Hash<T*> {
    std::size_t operator()(T* pointer) const;
};

template <typename T> using Grid = Stack<Stack<T>>;

template <typename T>
inline constexpr bool is_stack = false;
template <typename T>
inline constexpr bool is_stack<Stack<T>> = true;

template <Ordered T>
const T& largest(const T& a, const T& b) requires(sizeof(T) <= 64) {
    return a < b ? b : a;
}

template class Stack<int>;
extern template class Stack<long>;

}  // namespace ds
